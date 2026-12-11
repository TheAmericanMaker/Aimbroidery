import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  secrets: new Map<string, string>(),
}));

vi.mock("../repositories", () => ({
  settingsRepo: {
    getMultiple: vi.fn(async (keys: string[]) =>
      Object.fromEntries(keys.filter((k) => mocks.settings.has(k)).map((k) => [k, mocks.settings.get(k)!])),
    ),
  },
}));

vi.mock("../credentialVault", () => ({
  credentialVault: {
    getMultiple: vi.fn(async (keys: string[]) =>
      Object.fromEntries(keys.filter((k) => mocks.secrets.has(k)).map((k) => [k, mocks.secrets.get(k)!])),
    ),
  },
}));

import {
  emptyProviderConfig,
  loadAIProviderConfig,
  normalizeOllamaEndpoint,
  providerConfigToSettings,
  resolveConfiguredProvider,
  resolveProviderFromConfig,
} from "./providerConfig";

describe("AI provider configuration", () => {
  beforeEach(() => {
    mocks.settings = new Map();
    mocks.secrets = new Map();
  });

  it("loads provider, models, endpoints, and vault keys", async () => {
    mocks.settings = new Map([
      ["ai_provider", "google"],
      ["ai_google_model", "gemini-2.5-pro"],
      ["ai_ollama_endpoint", "http://localhost:11434/"],
      ["ai_custom_base_url", "http://localhost:1234/v1"],
    ]);
    mocks.secrets = new Map([["ai_google_key", "AIza-test"]]);

    const config = await loadAIProviderConfig();
    expect(config.provider).toBe("google");
    expect(config.models.google).toBe("gemini-2.5-pro");
    expect(config.apiKeys.google).toBe("AIza-test");
    expect(config.ollamaEndpoint).toBe("http://localhost:11434");
    expect(config.customBaseUrl).toBe("http://localhost:1234/v1");
  });

  it("normalizes the legacy hosted provider value", async () => {
    mocks.settings = new Map([["ai_provider", "bobbinboss"]]);
    expect((await loadAIProviderConfig()).provider).toBe("hosted");
  });

  it("replaces the retired Ollama cloud endpoint with the local default", () => {
    expect(normalizeOllamaEndpoint("https://ollama.com")).toBe("http://localhost:11434");
    expect(normalizeOllamaEndpoint("")).toBe("http://localhost:11434");
    expect(normalizeOllamaEndpoint("http://192.168.1.10:11434/")).toBe("http://192.168.1.10:11434");
  });

  it("round-trips through settings entries with a value for every catalog key", () => {
    const config = emptyProviderConfig();
    config.provider = "openrouter";
    config.apiKeys.openrouter = " sk-or-test ";
    config.models.openrouter = "openai/gpt-4.1";

    const entries = providerConfigToSettings(config);
    expect(entries.ai_provider).toBe("openrouter");
    expect(entries.ai_openrouter_key).toBe("sk-or-test");
    expect(entries.ai_openrouter_model).toBe("openai/gpt-4.1");
    expect(entries.ai_anthropic_key).toBe("");
    expect(entries.ai_ollama_endpoint).toBe("http://localhost:11434");
  });

  it("refuses cloud providers without an API key", () => {
    const config = emptyProviderConfig();
    config.provider = "anthropic";
    const result = resolveProviderFromConfig(config);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/API key/);
  });

  it("resolves a cloud provider to its registry model and key", () => {
    const config = emptyProviderConfig();
    config.provider = "anthropic";
    config.apiKeys.anthropic = "sk-ant-test";
    const result = resolveProviderFromConfig(config);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.resolved.apiKey).toBe("sk-ant-test");
      expect(result.resolved.model.id).toBe("claude-sonnet-4-6");
      expect(result.resolved.model.api).toBe("anthropic-messages");
    }
  });

  it("gives Ollama a placeholder key and the /v1 endpoint", () => {
    const config = emptyProviderConfig();
    config.provider = "ollama";
    config.models.ollama = "llama3.2";
    const result = resolveProviderFromConfig(config);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.resolved.apiKey).toBe("ollama");
      expect(result.resolved.model.baseUrl).toBe("http://localhost:11434/v1");
    }
  });

  it("requires a base URL and model id for OpenAI-compatible endpoints", () => {
    const config = emptyProviderConfig();
    config.provider = "openai-compatible";
    expect(resolveProviderFromConfig(config).ok).toBe(false);

    config.customBaseUrl = "http://localhost:1234/v1";
    expect(resolveProviderFromConfig(config).ok).toBe(false);

    config.models["openai-compatible"] = "qwen2.5-coder";
    const result = resolveProviderFromConfig(config);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.resolved.model.baseUrl).toBe("http://localhost:1234/v1");
      expect(result.resolved.model.api).toBe("openai-completions");
    }
  });

  it("does not resolve the hosted provider through bring-your-own settings", () => {
    const config = emptyProviderConfig();
    config.provider = "hosted";
    expect(resolveProviderFromConfig(config).ok).toBe(false);
  });

  it("returns null from storage when nothing usable is configured", async () => {
    mocks.settings = new Map([["ai_provider", "openai"]]);
    expect(await resolveConfiguredProvider()).toBeNull();

    mocks.secrets = new Map([["ai_openai_key", "sk-test"]]);
    const resolved = await resolveConfiguredProvider();
    expect(resolved?.model.id).toBe("gpt-4.1");
  });
});
