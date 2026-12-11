import { describe, it, expect } from "vitest";
import {
  type HostedServiceId,
  type ServiceAvailabilityConfig,
  isHostedServiceAvailable,
} from "./serviceAvailability";

describe("Hosted service availability", () => {
  it("returns false for every hosted service when config is empty", () => {
    const config: ServiceAvailabilityConfig = {};
    const services: HostedServiceId[] = [
      "hostedAi",
      "hostedBackup",
      "hostedCustomerPortal",
      "hostedQuickBooks",
      "managedSync",
    ];
    for (const s of services) {
      expect(isHostedServiceAvailable(s, config)).toBe(false);
    }
  });

  it("returns false for every hosted service when enabled array is empty", () => {
    const config: ServiceAvailabilityConfig = { enabled: [] };
    const services: HostedServiceId[] = [
      "hostedAi",
      "hostedBackup",
      "hostedCustomerPortal",
      "hostedQuickBooks",
      "managedSync",
    ];
    for (const s of services) {
      expect(isHostedServiceAvailable(s, config)).toBe(false);
    }
  });

  it("returns true only for explicitly enabled services", () => {
    const config: ServiceAvailabilityConfig = { enabled: ["hostedAi", "managedSync"] };
    expect(isHostedServiceAvailable("hostedAi", config)).toBe(true);
    expect(isHostedServiceAvailable("managedSync", config)).toBe(true);
    expect(isHostedServiceAvailable("hostedBackup", config)).toBe(false);
    expect(isHostedServiceAvailable("hostedCustomerPortal", config)).toBe(false);
    expect(isHostedServiceAvailable("hostedQuickBooks", config)).toBe(false);
  });

  it("supports enabling all hosted services at once", () => {
    const all: HostedServiceId[] = [
      "hostedAi",
      "hostedBackup",
      "hostedCustomerPortal",
      "hostedQuickBooks",
      "managedSync",
    ];
    const config: ServiceAvailabilityConfig = { enabled: all };
    for (const s of all) {
      expect(isHostedServiceAvailable(s, config)).toBe(true);
    }
  });
});
