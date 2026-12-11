import { describe, it, expect, vi, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// NOTE: The old provider-constructor tests (createOllamaProvider,
// createAnthropicProvider, createOpenAIProvider) and their tool-calling tests
// were removed during the pi-ai migration. Those provider APIs no longer
// exist — chat is now handled by pi-agent-core via agentFactory.ts.
//
// Remaining coverage:
//   1. Skill registry (register, filter, execute, tool-definition conversion)
//   2. Ollama server management (checkOllamaServer, listOllamaModels,
//      deleteOllamaModel, checkModelToolSupport) — these use the Tauri
//      invoke proxy, so we mock @tauri-apps/api/core.
//   3. Context / hallucination guard
// ---------------------------------------------------------------------------

// --- Mock Tauri invoke for ollamaManagement tests ---
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

// ── Skill registry tests ──────────────────────────────────────────────────

describe("Skill registry", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("registers and retrieves skills", async () => {
    const { registerSkill, getAvailableSkills } = await import("./skills/registry");

    registerSkill({
      name: "test_skill",
      description: "A test skill",
      parameters: { type: "object", properties: {}, required: [] },
      requiresDbAccess: false,
      execute: async () => "test result",
    });

    const skills = getAvailableSkills(false);
    expect(skills.some((s) => s.name === "test_skill")).toBe(true);
  });

  it("filters DB-access skills when disabled", async () => {
    const { registerSkill, getAvailableSkills } = await import("./skills/registry");

    registerSkill({
      name: "no_db",
      description: "No DB",
      parameters: { type: "object", properties: {} },
      requiresDbAccess: false,
      execute: async () => "ok",
    });
    registerSkill({
      name: "needs_db",
      description: "Needs DB",
      parameters: { type: "object", properties: {} },
      requiresDbAccess: true,
      execute: async () => "ok",
    });

    const withoutDb = getAvailableSkills(false);
    expect(withoutDb.some((s) => s.name === "no_db")).toBe(true);
    expect(withoutDb.some((s) => s.name === "needs_db")).toBe(false);

    const withDb = getAvailableSkills(true);
    expect(withDb.some((s) => s.name === "needs_db")).toBe(true);
  });

  it("executes skills and returns results", async () => {
    const { registerSkill, executeSkill } = await import("./skills/registry");

    registerSkill({
      name: "greet",
      description: "Greet",
      parameters: { type: "object", properties: {} },
      requiresDbAccess: false,
      execute: async (params) => `Hello ${params.name}!`,
    });

    const result = await executeSkill("greet", { name: "World" });
    expect(result).toBe("Hello World!");
  });

  it("handles unknown skill gracefully", async () => {
    const { executeSkill } = await import("./skills/registry");
    const result = await executeSkill("nonexistent", {});
    expect(result).toContain("Unknown skill");
  });

  it("handles skill execution errors gracefully", async () => {
    const { registerSkill, executeSkill } = await import("./skills/registry");

    registerSkill({
      name: "failing_skill",
      description: "Fails",
      parameters: { type: "object", properties: {} },
      requiresDbAccess: false,
      execute: async () => {
        throw new Error("Boom");
      },
    });

    const result = await executeSkill("failing_skill", {});
    expect(result).toContain("Error executing failing_skill");
    expect(result).toContain("Boom");
  });

  it("converts skills to AITool format", async () => {
    const { registerSkill, getToolDefinitions } = await import("./skills/registry");

    registerSkill({
      name: "my_tool",
      description: "My tool",
      parameters: {
        type: "object",
        properties: { q: { type: "string", description: "query" } },
        required: ["q"],
      },
      requiresDbAccess: false,
      execute: async () => "ok",
    });

    const tools = getToolDefinitions(false);
    const tool = tools.find((t) => t.name === "my_tool");
    expect(tool).toBeDefined();
    expect(tool!.parameters.properties.q.type).toBe("string");
  });
});

// ── Ollama server management tests ────────────────────────────────────────
// These functions live in ollamaManagement.ts and use Tauri invoke() to
// proxy HTTP calls through the Rust backend (bypassing CORS).

describe("Ollama server management", () => {
  let mockInvoke: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    const core = await import("@tauri-apps/api/core");
    mockInvoke = vi.mocked(core.invoke);
    mockInvoke.mockReset();
  });

  it("checkOllamaServer detects running server", async () => {
    mockInvoke
      .mockResolvedValueOnce({ status: 200, body: "Ollama is running", ok: true })
      .mockResolvedValueOnce({ status: 200, body: '{"version":"0.3.0"}', ok: true });

    const { checkOllamaServer } = await import("./ollamaManagement");
    const result = await checkOllamaServer("http://localhost:11434");
    expect(result.running).toBe(true);
    expect(result.version).toBe("0.3.0");
  });

  it("checkOllamaServer detects offline server", async () => {
    mockInvoke.mockRejectedValue(new Error("Connection refused"));

    const { checkOllamaServer } = await import("./ollamaManagement");
    const result = await checkOllamaServer("http://localhost:11434");
    expect(result.running).toBe(false);
  });

  it("listOllamaModels returns full model info", async () => {
    mockInvoke.mockResolvedValue({
      status: 200,
      ok: true,
      body: JSON.stringify({
        models: [
          {
            name: "llama3.2",
            size: 2100000000,
            modified_at: "2025-01-01T00:00:00Z",
            details: { parameter_size: "3B", quantization_level: "Q4_K_M", family: "llama" },
          },
          {
            name: "mistral",
            size: 4200000000,
            modified_at: "2025-01-02T00:00:00Z",
            details: { parameter_size: "7B", quantization_level: "Q4_0", family: "mistral" },
          },
        ],
      }),
    });

    const { listOllamaModels } = await import("./ollamaManagement");
    const models = await listOllamaModels("http://localhost:11434");
    expect(models).toHaveLength(2);
    expect(models[0].name).toBe("llama3.2");
    expect(models[0].parameter_size).toBe("3B");
    expect(models[0].size).toBe(2100000000);
    expect(models[0].family).toBe("llama");
    expect(models[1].name).toBe("mistral");
    expect(models[1].parameter_size).toBe("7B");
  });

  it("deleteOllamaModel succeeds on 200", async () => {
    mockInvoke.mockResolvedValue({ status: 200, body: "", ok: true });

    const { deleteOllamaModel } = await import("./ollamaManagement");
    await expect(deleteOllamaModel("http://localhost:11434", "llama3.2")).resolves.toBeUndefined();

    expect(mockInvoke).toHaveBeenCalledWith("ollama_proxy_request", {
      request: expect.objectContaining({
        url: "http://localhost:11434/api/delete",
        method: "DELETE",
      }),
    });
  });

  it("deleteOllamaModel throws on 404", async () => {
    mockInvoke.mockResolvedValue({ status: 404, body: "model not found", ok: false });

    const { deleteOllamaModel } = await import("./ollamaManagement");
    await expect(deleteOllamaModel("http://localhost:11434", "nonexistent")).rejects.toThrow("Failed to delete model");
  });
});

// ── checkModelToolSupport tests ───────────────────────────────────────────

describe("checkModelToolSupport", () => {
  let mockInvoke: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    const core = await import("@tauri-apps/api/core");
    mockInvoke = vi.mocked(core.invoke);
    mockInvoke.mockReset();
  });

  it("returns true for -cloud suffix model without making API call", async () => {
    const { checkModelToolSupport } = await import("./ollamaManagement");
    const result = await checkModelToolSupport("http://localhost:11434", "deepseek-v3.1:671b-cloud");

    expect(result).toBe(true);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("returns true when model supports tools", async () => {
    mockInvoke.mockResolvedValue({
      status: 200,
      ok: true,
      body: JSON.stringify({ message: { content: "" }, model: "llama3.2" }),
    });

    const { checkModelToolSupport } = await import("./ollamaManagement");
    const result = await checkModelToolSupport("http://localhost:11434", "llama3.2");
    expect(result).toBe(true);
  });

  it("returns false when model does not support tools", async () => {
    mockInvoke.mockResolvedValue({
      status: 400,
      ok: false,
      body: "model xyz does not support tools",
    });

    const { checkModelToolSupport } = await import("./ollamaManagement");
    const result = await checkModelToolSupport("http://localhost:11434", "phi3:mini");
    expect(result).toBe(false);
  });

  it("returns false when connection fails", async () => {
    mockInvoke.mockRejectedValue(new Error("Connection refused"));

    const { checkModelToolSupport } = await import("./ollamaManagement");
    const result = await checkModelToolSupport("http://localhost:11434", "test");
    expect(result).toBe(false);
  });
});

// ── Context / hallucination guard tests ───────────────────────────────────

describe("Hallucination guard in system prompt", () => {
  it("BASE_SYSTEM_PROMPT contains hallucination guard", async () => {
    const contextModule = await import("./context");
    const prompt = await contextModule.buildGeneralContext();
    expect(prompt).toContain("Never invent or fabricate shop-specific data");
    expect(prompt).toContain("cannot retrieve the requested information");
  });
});
