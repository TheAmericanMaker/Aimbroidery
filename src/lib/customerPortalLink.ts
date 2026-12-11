/**
 * customerPortalLink — Resolves the best portal URL for a customer-facing link
 * (e.g., printed on a job sheet QR code, emailed to a customer, etc.).
 *
 * Priority chain:
 *   1. Explicitly configured cloud customer portal — if cloud sync is enabled
 *      and cloud auth is active. Works anywhere,
 *      including when the customer is off-premises.
 *   2. Embedded LAN portal (http://<lan-host>:<port>/order/{token}) —
 *      if the local axum server is running. Works only on the shop's LAN.
 *   3. null — no reachable portal; caller should skip the link/QR and fall
 *      back to a human-readable identifier (order number, etc.).
 *
 * Tokens are minted lazily and are idempotent (portal_tokens table stores
 * one active token per entity, with a default 90-day expiry for customer-facing
 * links). Safe to call repeatedly.
 */
import { invoke } from "@tauri-apps/api/core";
import { portalRepo, settingsRepo } from "./repositories";
import { getCustomerPortalUrl, isCloudAuthEnabled } from "./cloudAuthClient";

export type PortalLinkKind = "cloud" | "lan" | "none";

export interface PortalLinkResult {
  url: string | null;
  kind: PortalLinkKind;
}

/**
 * Resolve the best portal URL for an order. Returns `{ url: null, kind: "none" }`
 * if neither the cloud portal nor the LAN portal is reachable.
 */
export async function buildOrderPortalUrl(orderId: number): Promise<PortalLinkResult> {
  // Mint or reuse the token first — we need it for either destination.
  let token: string;
  try {
    token = await portalRepo.getOrCreateOrderToken(orderId);
  } catch {
    return { url: null, kind: "none" };
  }

  // 1. Cloud customer portal — preferred when sync is enabled and auth is active.
  try {
    const syncEnabled = await settingsRepo.get("portal_sync_enabled");
    if (syncEnabled === "true" && (await isCloudAuthEnabled())) {
      const url = await getCustomerPortalUrl(`/order/${token}`);
      if (url) return { url, kind: "cloud" };
    }
  } catch {
    // Fall through to LAN check
  }

  // 2. Embedded LAN portal — fallback for on-premises shops without cloud sync.
  try {
    const status = await invoke<{ running: boolean; lan_url?: string }>("portal_status");
    if (status.running && status.lan_url) {
      return { url: `${status.lan_url}/order/${token}`, kind: "lan" };
    }
  } catch {
    // Portal plugin unavailable or not initialized
  }

  return { url: null, kind: "none" };
}
