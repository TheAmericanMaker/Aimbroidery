import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getMultiple: vi.fn(),
  set: vi.fn(),
}));

vi.mock("./repositories", () => ({
  settingsRepo: {
    getMultiple: mocks.getMultiple,
    set: mocks.set,
  },
}));

import {
  HostedServiceConfigurationError,
  getAccountPortalUrl,
  getCustomerPortalUrl,
  getHostedAiEndpoint,
  getHostedApiEndpoint,
  loadHostedServiceConfiguration,
  setHostedApiEndpoint,
} from "./hostedServiceConfig";

describe("hosted service configuration", () => {
  beforeEach(() => {
    mocks.getMultiple.mockReset();
    mocks.set.mockReset();
  });

  it("is unavailable when no endpoint has been explicitly configured", async () => {
    mocks.getMultiple.mockResolvedValue({});

    await expect(loadHostedServiceConfiguration()).resolves.toEqual({
      apiEndpoint: null,
      aiEndpoint: null,
      accountPortalUrl: null,
      customerPortalUrl: null,
    });
    await expect(getHostedApiEndpoint()).resolves.toBeNull();
    await expect(getHostedAiEndpoint()).resolves.toBeNull();
    await expect(getAccountPortalUrl("/account")).resolves.toBeNull();
    await expect(getCustomerPortalUrl("/order/token")).resolves.toBeNull();
  });

  it("rejects retired BobbinBoss domains even when they were persisted", async () => {
    mocks.getMultiple.mockResolvedValue({
      cloud_auth_endpoint: "https://api.bobbinboss.com",
      ai_bobbinboss_endpoint: "https://api.bobbinboss.com/v1",
      account_portal_url: "https://account.bobbinboss.com",
      customer_portal_url: "https://cp.bobbinboss.com",
    });

    await expect(loadHostedServiceConfiguration()).resolves.toEqual({
      apiEndpoint: null,
      aiEndpoint: null,
      accountPortalUrl: null,
      customerPortalUrl: null,
    });
  });

  it("normalizes explicit HTTPS endpoints and derives the AI endpoint", async () => {
    mocks.getMultiple.mockResolvedValue({
      cloud_auth_endpoint: "https://api.example.test/",
      account_portal_url: "https://account.example.test/",
      customer_portal_url: "https://customers.example.test/",
    });

    await expect(loadHostedServiceConfiguration()).resolves.toEqual({
      apiEndpoint: "https://api.example.test",
      aiEndpoint: "https://api.example.test/v1",
      accountPortalUrl: "https://account.example.test",
      customerPortalUrl: "https://customers.example.test",
    });
    await expect(getAccountPortalUrl("billing")).resolves.toBe("https://account.example.test/billing");
    await expect(getCustomerPortalUrl("/order/token")).resolves.toBe("https://customers.example.test/order/token");
  });

  it("allows HTTP only for loopback development endpoints", async () => {
    mocks.getMultiple.mockResolvedValue({ cloud_auth_endpoint: "http://localhost:8080/" });
    await expect(getHostedApiEndpoint()).resolves.toBe("http://localhost:8080");

    mocks.getMultiple.mockResolvedValue({ cloud_auth_endpoint: "http://api.example.test" });
    await expect(getHostedApiEndpoint()).resolves.toBeNull();
  });

  it("refuses to persist invalid, insecure, or retired endpoints", async () => {
    for (const endpoint of [
      "not-a-url",
      "ftp://api.example.test",
      "http://api.example.test",
      "https://api.bobbinboss.com",
    ]) {
      await expect(setHostedApiEndpoint(endpoint)).rejects.toBeInstanceOf(HostedServiceConfigurationError);
    }
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("persists a normalized explicit endpoint and supports clearing it", async () => {
    await setHostedApiEndpoint("https://api.example.test/");
    expect(mocks.set).toHaveBeenLastCalledWith("cloud_auth_endpoint", "https://api.example.test");

    await setHostedApiEndpoint("  ");
    expect(mocks.set).toHaveBeenLastCalledWith("cloud_auth_endpoint", "");
  });
});
