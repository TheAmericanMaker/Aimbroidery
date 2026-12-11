import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  values: {} as Record<string, string>,
  get: vi.fn(async (key: string) => mocks.values[key] ?? null),
  getMultiple: vi.fn(async (keys: string[]) =>
    Object.fromEntries(keys.filter((key) => key in mocks.values).map((key) => [key, mocks.values[key]])),
  ),
  set: vi.fn(async (key: string, value: string) => {
    mocks.values[key] = value;
  }),
}));

vi.mock("./repositories", () => ({
  settingsRepo: {
    get: mocks.get,
    getMultiple: mocks.getMultiple,
    set: mocks.set,
  },
}));

import {
  activateLicense,
  getCloudAuthStatus,
  getToken,
  isCloudAuthEnabled,
  resetCloudAuthState,
  setCloudEndpoint,
} from "./cloudAuthClient";

describe("cloud auth fail-closed configuration", () => {
  beforeEach(() => {
    mocks.values = {};
    mocks.get.mockClear();
    mocks.getMultiple.mockClear();
    mocks.set.mockClear();
    resetCloudAuthState();
    vi.stubGlobal("fetch", vi.fn());
  });

  it("does not treat a retained token as active without a configured endpoint", async () => {
    mocks.values.cloud_auth_jwt = "retained-token";

    await expect(isCloudAuthEnabled()).resolves.toBe(false);
    await expect(getCloudAuthStatus()).resolves.toMatchObject({
      configured: false,
      endpoint: null,
      portalUrl: null,
      active: false,
    });
  });

  it("does not send activation data when hosted services are not configured", async () => {
    const result = await activateLicense("access-key", "machine-id", "1.0.1");

    expect(result).toEqual({ success: false, error: "Hosted services are not configured." });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("becomes active only when both endpoint and token are present", async () => {
    mocks.values.cloud_auth_endpoint = "https://api.example.test";
    mocks.values.cloud_auth_jwt = "token";

    await expect(isCloudAuthEnabled()).resolves.toBe(true);
    await expect(getCloudAuthStatus()).resolves.toMatchObject({
      configured: true,
      endpoint: "https://api.example.test",
      active: true,
    });
  });

  it("clears a token minted for a different endpoint when the endpoint changes", async () => {
    mocks.values.cloud_auth_endpoint = "https://old.example.test";
    mocks.values.cloud_auth_jwt = "old-endpoint-token";
    await getToken();

    await setCloudEndpoint("https://new.example.test");

    expect(mocks.values.cloud_auth_endpoint).toBe("https://new.example.test");
    expect(mocks.values.cloud_auth_jwt).toBe("");
    await expect(isCloudAuthEnabled()).resolves.toBe(false);
  });

  it("preserves the token when the normalized endpoint is unchanged", async () => {
    mocks.values.cloud_auth_endpoint = "https://api.example.test";
    mocks.values.cloud_auth_jwt = "current-token";
    await getToken();

    await setCloudEndpoint("https://api.example.test/");

    expect(mocks.values.cloud_auth_jwt).toBe("current-token");
    await expect(isCloudAuthEnabled()).resolves.toBe(true);
  });
});
