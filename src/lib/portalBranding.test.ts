import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetMultiple = vi.fn();

vi.mock("./repositories", () => ({
  settingsRepo: {
    getMultiple: (keys: string[]) => mockGetMultiple(keys),
  },
}));

import {
  buildPortalBrandingSnapshot,
  normalizePortalAccentColor,
} from "./portalBranding";

describe("normalizePortalAccentColor", () => {
  it("accepts six-digit hex colors", () => {
    expect(normalizePortalAccentColor("#2563eb")).toBe("#2563eb");
    expect(normalizePortalAccentColor("#ABC123")).toBe("#ABC123");
  });

  it("rejects empty or unsafe color values", () => {
    expect(normalizePortalAccentColor("")).toBeNull();
    expect(normalizePortalAccentColor("blue")).toBeNull();
    expect(normalizePortalAccentColor("url(javascript:alert(1))")).toBeNull();
  });
});

describe("buildPortalBrandingSnapshot", () => {
  beforeEach(() => {
    mockGetMultiple.mockReset();
  });

  it("prefers portal-specific branding over business defaults", async () => {
    mockGetMultiple.mockResolvedValue({
      portal_shop_name: "Portal Shop",
      portal_logo_url: "https://cdn.example.com/logo.png",
      portal_contact_email: "portal@example.com",
      portal_contact_phone: "555-0101",
      portal_brand_color: "#0f766e",
      business_name: "Business Shop",
      business_email: "biz@example.com",
      business_phone: "555-9999",
    });

    await expect(buildPortalBrandingSnapshot()).resolves.toEqual({
      shop_name: "Portal Shop",
      logo_url: "https://cdn.example.com/logo.png",
      contact_email: "portal@example.com",
      contact_phone: "555-0101",
      accent_color: "#0f766e",
    });
  });

  it("falls back to business settings and default accent color", async () => {
    mockGetMultiple.mockResolvedValue({
      business_name: "Needleworks",
      business_email: "hello@needle.test",
      business_phone: "555-0202",
      portal_brand_color: "not-a-color",
    });

    await expect(buildPortalBrandingSnapshot()).resolves.toEqual({
      shop_name: "Needleworks",
      logo_url: null,
      contact_email: "hello@needle.test",
      contact_phone: "555-0202",
      accent_color: "#2563eb",
    });
  });
});
