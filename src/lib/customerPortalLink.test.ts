import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Mocks ───────────────────────────────────────────────────────────────────

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

const mockGetOrCreateOrderToken = vi.fn();
const mockSettingsGet = vi.fn();
vi.mock("./repositories", () => ({
  portalRepo: {
    getOrCreateOrderToken: (id: number) => mockGetOrCreateOrderToken(id),
  },
  settingsRepo: {
    get: (key: string) => mockSettingsGet(key),
  },
}));

const mockGetCustomerPortalUrl = vi.fn();
const mockIsCloudAuthEnabled = vi.fn();
vi.mock("./cloudAuthClient", () => ({
  getCustomerPortalUrl: (path: string) => mockGetCustomerPortalUrl(path),
  isCloudAuthEnabled: () => mockIsCloudAuthEnabled(),
}));

// Import AFTER mocks are installed
import { buildOrderPortalUrl } from "./customerPortalLink";

describe("buildOrderPortalUrl priority chain", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOrCreateOrderToken.mockResolvedValue("abc123token");
  });

  it("prefers the cloud customer portal when sync is enabled and cloud auth is active", async () => {
    mockSettingsGet.mockResolvedValue("true"); // portal_sync_enabled
    mockIsCloudAuthEnabled.mockResolvedValue(true);
    mockGetCustomerPortalUrl.mockResolvedValue("https://customers.example.test/order/abc123token");

    const result = await buildOrderPortalUrl(42);

    expect(result).toEqual({
      url: "https://customers.example.test/order/abc123token",
      kind: "cloud",
    });
    expect(mockGetCustomerPortalUrl).toHaveBeenCalledWith("/order/abc123token");
    // LAN fallback should not be consulted when cloud wins
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("falls back to the LAN portal when cloud sync is disabled", async () => {
    mockSettingsGet.mockResolvedValue("false");
    mockIsCloudAuthEnabled.mockResolvedValue(true); // auth active but sync off
    mockInvoke.mockResolvedValue({ running: true, lan_url: "http://192.168.1.50:8080" });

    const result = await buildOrderPortalUrl(7);

    expect(result).toEqual({
      url: "http://192.168.1.50:8080/order/abc123token",
      kind: "lan",
    });
    expect(mockGetCustomerPortalUrl).not.toHaveBeenCalled();
  });

  it("falls back to the LAN portal when sync is enabled but cloud auth is inactive", async () => {
    mockSettingsGet.mockResolvedValue("true");
    mockIsCloudAuthEnabled.mockResolvedValue(false); // no token
    mockInvoke.mockResolvedValue({ running: true, lan_url: "http://shop.local:8080" });

    const result = await buildOrderPortalUrl(99);

    expect(result.kind).toBe("lan");
    expect(result.url).toBe("http://shop.local:8080/order/abc123token");
  });

  it("falls back to the LAN portal when the customer portal URL is not configured", async () => {
    mockSettingsGet.mockResolvedValue("true");
    mockIsCloudAuthEnabled.mockResolvedValue(true);
    mockGetCustomerPortalUrl.mockResolvedValue(null);
    mockInvoke.mockResolvedValue({ running: true, lan_url: "http://shop.local:8080" });

    const result = await buildOrderPortalUrl(99);

    expect(result).toEqual({
      url: "http://shop.local:8080/order/abc123token",
      kind: "lan",
    });
  });

  it("returns none when neither cloud nor LAN portal is reachable", async () => {
    mockSettingsGet.mockResolvedValue("false");
    mockIsCloudAuthEnabled.mockResolvedValue(false);
    mockInvoke.mockResolvedValue({ running: false });

    const result = await buildOrderPortalUrl(1);

    expect(result).toEqual({ url: null, kind: "none" });
  });

  it("returns none when token minting fails (e.g., repo error)", async () => {
    mockGetOrCreateOrderToken.mockRejectedValue(new Error("db unavailable"));

    const result = await buildOrderPortalUrl(1);

    expect(result).toEqual({ url: null, kind: "none" });
    // Token failure short-circuits — should not consult portal status
    expect(mockSettingsGet).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("falls back to LAN when the cloud URL lookup throws", async () => {
    mockSettingsGet.mockResolvedValue("true");
    mockIsCloudAuthEnabled.mockRejectedValue(new Error("boom"));
    mockInvoke.mockResolvedValue({ running: true, lan_url: "http://shop.local:8080" });

    const result = await buildOrderPortalUrl(1);

    expect(result.kind).toBe("lan");
  });

  it("returns none when the LAN portal is not running and cloud is unavailable", async () => {
    mockSettingsGet.mockResolvedValue("false");
    mockIsCloudAuthEnabled.mockResolvedValue(false);
    mockInvoke.mockResolvedValue({ running: true }); // running but no lan_url (e.g., bind failed)

    const result = await buildOrderPortalUrl(1);

    expect(result).toEqual({ url: null, kind: "none" });
  });
});
