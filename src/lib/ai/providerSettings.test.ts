import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getMultiple: vi.fn(),
  setMultiple: vi.fn(),
}));

vi.mock("../repositories", () => ({
  settingsRepo: {
    getMultiple: mocks.getMultiple,
    setMultiple: mocks.setMultiple,
  },
}));

import {
  migrateLegacyAIProviderSettings,
  normalizeProviderType,
} from "./providerSettings";

describe("AI provider settings migration", () => {
  beforeEach(() => {
    mocks.getMultiple.mockReset();
    mocks.setMultiple.mockReset();
  });

  it("normalizes the legacy hosted provider value for callers", () => {
    expect(normalizeProviderType("bobbinboss")).toBe("hosted");
    expect(normalizeProviderType("hosted")).toBe("hosted");
    expect(normalizeProviderType("ollama")).toBe("ollama");
    expect(normalizeProviderType("unknown")).toBe("");
  });

  it("migrates legacy provider, quality, and endpoint settings", async () => {
    mocks.getMultiple.mockResolvedValue({
      ai_provider: "bobbinboss",
      ai_bobbinboss_quality: "powerful",
      ai_bobbinboss_endpoint: "https://api.example.test/v1",
    });

    await migrateLegacyAIProviderSettings();

    expect(mocks.setMultiple).toHaveBeenCalledWith({
      ai_provider: "hosted",
      ai_hosted_quality: "powerful",
      ai_hosted_endpoint: "https://api.example.test/v1",
    });
  });

  it("does not overwrite already migrated settings", async () => {
    mocks.getMultiple.mockResolvedValue({
      ai_provider: "hosted",
      ai_bobbinboss_quality: "fast",
      ai_hosted_quality: "balanced",
      ai_bobbinboss_endpoint: "https://legacy.example.test/v1",
      ai_hosted_endpoint: "https://current.example.test/v1",
    });

    await migrateLegacyAIProviderSettings();

    expect(mocks.setMultiple).not.toHaveBeenCalled();
  });

  it("preserves intentionally cleared canonical settings", async () => {
    mocks.getMultiple.mockResolvedValue({
      ai_provider: "hosted",
      ai_bobbinboss_quality: "powerful",
      ai_hosted_quality: "",
      ai_bobbinboss_endpoint: "https://legacy.example.test/v1",
      ai_hosted_endpoint: "",
    });

    await migrateLegacyAIProviderSettings();

    expect(mocks.setMultiple).not.toHaveBeenCalled();
  });
});
