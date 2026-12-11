import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  getToken: vi.fn(async () => "legacy-token"),
  getHostedAiEndpoint: vi.fn(async () => "https://api.example.test/v1"),
}));

vi.mock("../repositories", () => ({
  settingsRepo: {
    get: vi.fn(async (key: string) => mocks.settings.get(key) ?? null),
  },
}));

vi.mock("../credentialVault", () => ({
  credentialVault: { get: vi.fn(async () => null) },
}));

vi.mock("../featureFlags", () => ({ HOSTED_SERVICES_ENABLED: true }));
vi.mock("../cloudAuthClient", () => ({ getToken: mocks.getToken }));
vi.mock("../hostedServiceConfig", () => ({ getHostedAiEndpoint: mocks.getHostedAiEndpoint }));

import { resolveModel } from "./agentFactory";

describe("hosted AI provider read compatibility", () => {
  beforeEach(() => {
    mocks.settings = new Map([
      ["ai_provider", "bobbinboss"],
      ["ai_hosted_quality", "fast"],
    ]);
  });

  it("resolves the legacy persisted provider value even before migration completes", async () => {
    await expect(resolveModel()).resolves.toMatchObject({
      name: "Aimbroidery (fast)",
      baseUrl: "https://api.example.test/v1",
    });
  });
});
