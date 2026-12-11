import { settingsRepo } from "./repositories";
import type { CustomerPortalBranding } from "../../shared/types";

export function normalizePortalAccentColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const color = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color : null;
}

export async function buildPortalBrandingSnapshot(): Promise<CustomerPortalBranding> {
  const settings = await settingsRepo.getMultiple([
    "portal_shop_name",
    "portal_logo_url",
    "portal_contact_email",
    "portal_contact_phone",
    "portal_brand_color",
    "business_name",
    "business_email",
    "business_phone",
  ]);

  return {
    shop_name:
      settings.portal_shop_name ||
      settings.business_name ||
      "Aimbroidery Shop",
    logo_url: settings.portal_logo_url || null,
    contact_email:
      settings.portal_contact_email ||
      settings.business_email ||
      null,
    contact_phone:
      settings.portal_contact_phone ||
      settings.business_phone ||
      null,
    accent_color: normalizePortalAccentColor(settings.portal_brand_color) || "#2563eb",
  };
}
