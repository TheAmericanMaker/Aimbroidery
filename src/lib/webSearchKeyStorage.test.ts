import { beforeEach, describe, expect, it, vi } from "vitest";

// The web search API key must be encrypted at rest like other credentials.
// These tests run the real credentialVault against an in-memory settings
// table and a fake local cipher, so they check which keys get encrypted and
// that every read path decrypts, without depending on WebCrypto details.

const mocks = vi.hoisted(() => ({ settings: new Map<string, string>() }));

vi.mock("./repositories", () => ({
  settingsRepo: {
    get: vi.fn(async (k: string) => mocks.settings.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => void mocks.settings.set(k, v)),
    getMultiple: vi.fn(async (keys: string[]) =>
      Object.fromEntries(keys.filter((k) => mocks.settings.has(k)).map((k) => [k, mocks.settings.get(k)!])),
    ),
    setMultiple: vi.fn(async (entries: Record<string, string>) => {
      for (const [k, v] of Object.entries(entries)) mocks.settings.set(k, v);
    }),
  },
}));

vi.mock("./localEncryption", () => ({
  initLocalEncryption: vi.fn(async () => {}),
  isEncrypted: (v: string) => v.startsWith("enc:v1:"),
  encryptLocal: vi.fn(async (v: string) => `enc:v1:${btoa(v)}`),
  decryptLocal: vi.fn(async (v: string) => (v.startsWith("enc:v1:") ? atob(v.slice(7)) : v)),
}));

vi.mock("./cloudAuthClient", () => ({
  isCloudAuthEnabled: vi.fn(async () => false),
  storeVaultCredential: vi.fn(),
  retrieveVaultCredentials: vi.fn(),
  deleteVaultCredential: vi.fn(),
}));

vi.mock("./debugLogger", () => ({ debugLog: { system: vi.fn() } }));
vi.mock("./syncHealth", () => ({ recordSyncError: vi.fn() }));

import { credentialVault } from "./credentialVault";
import { loadIntegrationConfig, registerIntegration, saveIntegrationConfig } from "./integrations/registry";
import { webSearchIntegration } from "./integrations/definitions/webSearch";
import { getSearchConfig } from "./webSearch";

describe("web search API key storage", () => {
  beforeEach(() => {
    mocks.settings = new Map();
  });

  it("migrates an existing plaintext key to encrypted storage", async () => {
    mocks.settings.set("web_search_api_key", "serper-secret");
    mocks.settings.set("web_search_provider", "serper");

    const result = await credentialVault.migrateToEncrypted();

    expect(result.keys).toContain("web_search_api_key");
    expect(mocks.settings.get("web_search_api_key")).toMatch(/^enc:v1:/);
    expect(mocks.settings.get("web_search_api_key")).not.toContain("serper-secret");
    // Non-secret settings are left alone.
    expect(mocks.settings.get("web_search_provider")).toBe("serper");
  });

  it("encrypts on save and decrypts on load through the integration settings", async () => {
    registerIntegration(webSearchIntegration);
    await saveIntegrationConfig("web_search", { provider: "serpapi", api_key: "serpapi-secret", engine_id: "" });

    expect(mocks.settings.get("web_search_api_key")).toMatch(/^enc:v1:/);
    expect(mocks.settings.get("web_search_provider")).toBe("serpapi");

    const config = await loadIntegrationConfig("web_search");
    expect(config.api_key).toBe("serpapi-secret");
  });

  it("gives the search client the decrypted key", async () => {
    mocks.settings.set("web_search_provider", "serper");
    mocks.settings.set("web_search_api_key", `enc:v1:${btoa("serper-secret")}`);

    const config = await getSearchConfig();
    expect(config.apiKey).toBe("serper-secret");
  });
});
