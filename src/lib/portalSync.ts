/**
 * Portal Sync Service — pushes order/proof/invoice data to the cloud customer portal.
 *
 * The desktop app is the authoritative data source. This module pushes snapshots
 * to the cloud backend when portal-visible data changes, and polls for customer
 * proof responses (approve/reject) that need to be applied locally.
 *
 * Architecture:
 *   Desktop (SQLite) --push--> Cloud (PostgreSQL) --serve--> Customer browser
 *   Desktop <--poll-- Cloud (proof responses from customers)
 *
 * Sync is fire-and-forget from the caller's perspective. Failed pushes enter a
 * retry queue with exponential backoff.
 */

import { getToken, isCloudAuthEnabled } from "./cloudAuthClient";
import { getHostedApiEndpoint } from "./hostedServiceConfig";
import { settingsRepo } from "./repositories";
import { query, execute } from "./database";
import { buildPortalBrandingSnapshot } from "./portalBranding";
import { recordSyncError, recordSyncOk } from "./syncHealth";
import type {
  CustomerPortalOrder,
  CustomerPortalProof,
  CustomerPortalInvoice,
  CustomerPortalProofResponse,
} from "../../shared/types";

// ── Configuration ───────────────────────────────────────────────────────────

const POLL_INTERVAL_MS = 60_000; // 60 seconds
const MAX_RETRY_DELAY_MS = 5 * 60_000; // 5 minutes
const INITIAL_RETRY_DELAY_MS = 1_000; // 1 second

// ── Types ───────────────────────────────────────────────────────────────────

interface SyncItem {
  type: "order" | "proof" | "invoice";
  id: number;
  retryCount: number;
  nextRetryAt: number;
}

interface SyncStatus {
  enabled: boolean;
  lastSyncAt: string | null;
  pendingItems: number;
  lastError: string | null;
}

// ── State ───────────────────────────────────────────────────────────────────

let retryQueue: SyncItem[] = [];
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let syncEnabled = false;
let lastSyncAt: string | null = null;
let lastError: string | null = null;

// ── Cloud fetch helper ──────────────────────────────────────────────────────

async function portalFetch<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ ok: boolean; data?: T; error?: string }> {
  const [endpoint, token] = await Promise.all([getHostedApiEndpoint(), getToken()]);

  if (!endpoint) {
    return { ok: false, error: "Hosted services are not configured" };
  }

  if (!token) {
    return { ok: false, error: "No cloud auth token" };
  }

  try {
    const res = await fetch(`${endpoint}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (res.ok) {
      const data = (await res.json()) as T;
      return { ok: true, data };
    }

    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    return { ok: false, error: errBody.error || `HTTP ${res.status}` };
  } catch (err: any) {
    return { ok: false, error: err.message || "Network error" };
  }
}

// ── Snapshot builders ───────────────────────────────────────────────────────

/**
 * Default token lifetime if no explicit expiry is configured.
 * Public portal links are reasonably long-lived (customer may hold onto an
 * email invoice for weeks) but must not be open-ended — stale links leak PII
 * if forwarded. 90 days balances "still works when customer comes back" with
 * "doesn't sit in an inbox forever."
 */
const DEFAULT_TOKEN_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Look up the explicit `expires_at` for a portal token, falling back to a
 * computed expiry based on token creation time + configured/default lifetime.
 * Returns ISO 8601 string or null if the token row cannot be found.
 */
async function resolveTokenExpiry(token: string): Promise<string | null> {
  if (!token) return null;

  const rows = await query<{ expires_at: string | null; created_at: string | null }>(
    `SELECT expires_at, created_at FROM portal_tokens WHERE token = $1`,
    [token],
  );
  if (rows.length === 0) return null;

  if (rows[0].expires_at) {
    return new Date(rows[0].expires_at).toISOString();
  }

  // No explicit expiry recorded — compute from created_at + configured lifetime.
  const lifetimeSetting = await settingsRepo.get("portal_token_lifetime_days").catch(() => null);
  const lifetimeMs = lifetimeSetting
    ? Math.max(1, parseInt(lifetimeSetting, 10)) * 24 * 60 * 60 * 1000
    : DEFAULT_TOKEN_LIFETIME_MS;

  const createdMs = rows[0].created_at ? new Date(rows[0].created_at).getTime() : Date.now();
  return new Date(createdMs + lifetimeMs).toISOString();
}

async function buildOrderSnapshot(orderId: number): Promise<CustomerPortalOrder | null> {
  const rows = await query<{
    portal_token: string;
    order_number: string;
    status: string;
    order_date: string | null;
    due_date: string | null;
    garment_type: string | null;
    garment_color: string | null;
    notes: string | null;
    total_price: number | null;
    rush: number;
    customer_name: string | null;
    customer_company: string | null;
  }>(
    `SELECT o.portal_token, o.order_number, o.status, o.order_date, o.due_date,
            o.garment_type, o.garment_color, o.notes, o.total_price, o.rush,
            c.name as customer_name, c.company as customer_company
     FROM orders o
     LEFT JOIN customers c ON o.customer_id = c.id
     WHERE o.id = $1 AND o.portal_token IS NOT NULL AND o.deleted_at IS NULL`,
    [orderId],
  );

  if (rows.length === 0) return null;
  const r = rows[0];

  return {
    portal_token: r.portal_token,
    token_expires_at: await resolveTokenExpiry(r.portal_token),
    order_number: r.order_number,
    status: r.status,
    order_date: r.order_date,
    due_date: r.due_date,
    garment_type: r.garment_type,
    garment_color: r.garment_color,
    notes: r.notes,
    total_price: r.total_price,
    rush: !!r.rush,
    customer_name: r.customer_name,
    customer_company: r.customer_company,
  };
}

async function buildProofSnapshot(approvalId: number): Promise<CustomerPortalProof | null> {
  const rows = await query<{
    portal_token: string;
    approval_status: string;
    notes: string | null;
    version_number: number | null;
    version_notes: string | null;
    design_name: string;
    design_description: string | null;
    order_number: string | null;
    order_status: string | null;
    customer_name: string | null;
  }>(
    `SELECT da.portal_token, da.status as approval_status, da.notes,
            dv.version_number, dv.notes as version_notes,
            d.name as design_name, d.description as design_description,
            o.order_number, o.status as order_status,
            c.name as customer_name
     FROM design_approvals da
     JOIN design_versions dv ON da.design_version_id = dv.id
     JOIN designs d ON dv.design_id = d.id
     LEFT JOIN orders o ON da.order_id = o.id
     LEFT JOIN customers c ON da.customer_id = c.id
     WHERE da.id = $1 AND da.portal_token IS NOT NULL`,
    [approvalId],
  );

  if (rows.length === 0) return null;
  const r = rows[0];

  return {
    portal_token: r.portal_token,
    token_expires_at: await resolveTokenExpiry(r.portal_token),
    approval_status: r.approval_status,
    notes: r.notes,
    version_number: r.version_number,
    version_notes: r.version_notes,
    design_name: r.design_name,
    design_description: r.design_description,
    order_number: r.order_number,
    order_status: r.order_status,
    customer_name: r.customer_name,
    proof_image_url: null, // TODO: generate pre-signed S3 URL for proof image
  };
}

async function buildInvoiceSnapshot(invoiceId: number): Promise<CustomerPortalInvoice | null> {
  const rows = await query<{
    portal_token: string;
    invoice_number: string;
    status: string;
    issue_date: string | null;
    due_date: string | null;
    subtotal: number | null;
    tax_rate: number | null;
    tax_amount: number | null;
    total: number | null;
    notes: string | null;
    paid_date: string | null;
    customer_name: string | null;
    customer_company: string | null;
    customer_email: string | null;
  }>(
    `SELECT i.portal_token, i.invoice_number, i.status, i.issue_date, i.due_date,
            i.subtotal, i.tax_rate, i.tax_amount, i.total, i.notes, i.paid_date,
            c.name as customer_name, c.company as customer_company,
            c.email as customer_email
     FROM invoices i
     LEFT JOIN customers c ON i.customer_id = c.id
     WHERE i.id = $1 AND i.portal_token IS NOT NULL AND i.deleted_at IS NULL`,
    [invoiceId],
  );

  if (rows.length === 0) return null;
  const r = rows[0];

  return {
    portal_token: r.portal_token,
    token_expires_at: await resolveTokenExpiry(r.portal_token),
    invoice_number: r.invoice_number,
    status: r.status,
    issue_date: r.issue_date,
    due_date: r.due_date,
    subtotal: r.subtotal,
    tax_rate: r.tax_rate,
    tax_amount: r.tax_amount,
    total: r.total,
    notes: r.notes,
    paid_date: r.paid_date,
    customer_name: r.customer_name,
    customer_company: r.customer_company,
    customer_email: r.customer_email,
  };
}

// ── Internal push helpers (throw on failure — used by retry queue) ───────────

/** Push portal branding for the current license. */
export async function syncPortalBranding(): Promise<void> {
  if (!syncEnabled) return;
  const snapshot = await buildPortalBrandingSnapshot();
  const result = await portalFetch("PUT", "/cp/sync/branding", snapshot);
  if (!result.ok) throw new Error(result.error || "Branding sync failed");
  lastSyncAt = new Date().toISOString();
  lastError = null;
}

/** Push an order snapshot; throws on failure so the retry queue can apply backoff. */
async function pushOrder(orderId: number): Promise<void> {
  const snapshot = await buildOrderSnapshot(orderId);
  if (!snapshot) return;
  const result = await portalFetch("POST", "/cp/sync/orders", { items: [snapshot] });
  if (!result.ok) throw new Error(result.error || "Order sync failed");
  lastSyncAt = new Date().toISOString();
  lastError = null;
}

/** Push a proof snapshot; throws on failure. */
async function pushProof(approvalId: number): Promise<void> {
  const snapshot = await buildProofSnapshot(approvalId);
  if (!snapshot) return;
  const result = await portalFetch("POST", "/cp/sync/proofs", { items: [snapshot] });
  if (!result.ok) throw new Error(result.error || "Proof sync failed");
  lastSyncAt = new Date().toISOString();
  lastError = null;
}

/** Push an invoice snapshot; throws on failure. */
async function pushInvoice(invoiceId: number): Promise<void> {
  const snapshot = await buildInvoiceSnapshot(invoiceId);
  if (!snapshot) return;
  const result = await portalFetch("POST", "/cp/sync/invoices", { items: [snapshot] });
  if (!result.ok) throw new Error(result.error || "Invoice sync failed");
  lastSyncAt = new Date().toISOString();
  lastError = null;
}

// ── Push functions (called by repositories) ─────────────────────────────────

/** Push an order snapshot to the cloud. Call after order create/update. */
export async function syncOrder(orderId: number): Promise<void> {
  if (!syncEnabled) return;
  try {
    await pushOrder(orderId);
  } catch (err: any) {
    lastError = err.message || "Sync failed";
    enqueueRetry({ type: "order", id: orderId, retryCount: 0, nextRetryAt: 0 });
  }
}

/** Push a proof snapshot to the cloud. Call after proof create/update. */
export async function syncProof(approvalId: number): Promise<void> {
  if (!syncEnabled) return;
  try {
    await pushProof(approvalId);
  } catch (err: any) {
    lastError = err.message || "Sync failed";
    enqueueRetry({ type: "proof", id: approvalId, retryCount: 0, nextRetryAt: 0 });
  }
}

/** Push an invoice snapshot to the cloud. Call after invoice create/update. */
export async function syncInvoice(invoiceId: number): Promise<void> {
  if (!syncEnabled) return;
  try {
    await pushInvoice(invoiceId);
  } catch (err: any) {
    lastError = err.message || "Sync failed";
    enqueueRetry({ type: "invoice", id: invoiceId, retryCount: 0, nextRetryAt: 0 });
  }
}

/** Remove a portal entry from the cloud (e.g., order cancelled). */
export async function removePortalEntry(
  entityType: "order" | "proof" | "invoice",
  portalToken: string,
): Promise<void> {
  if (!syncEnabled) return;
  await portalFetch("DELETE", `/cp/sync/${entityType}/${portalToken}`);
}

// ── Retry queue ─────────────────────────────────────────────────────────────

function enqueueRetry(item: SyncItem): void {
  // Deduplicate: don't add if same type+id already queued
  const existing = retryQueue.findIndex(
    (q) => q.type === item.type && q.id === item.id,
  );
  if (existing >= 0) {
    retryQueue[existing] = item;
  } else {
    retryQueue.push(item);
  }

  scheduleRetryProcessing();
}

function scheduleRetryProcessing(): void {
  if (retryTimer) return;

  const nextItem = retryQueue.reduce(
    (earliest, item) =>
      item.nextRetryAt < earliest ? item.nextRetryAt : earliest,
    Infinity,
  );

  const delay = Math.max(0, nextItem - Date.now());
  retryTimer = setTimeout(processRetryQueue, delay);
}

async function processRetryQueue(): Promise<void> {
  retryTimer = null;
  const now = Date.now();
  const ready = retryQueue.filter((item) => item.nextRetryAt <= now);
  retryQueue = retryQueue.filter((item) => item.nextRetryAt > now);

  for (const item of ready) {
    try {
      // Call the throwing helpers directly so failures propagate here
      // and trigger the exponential backoff below. (fixes D2.2)
      if (item.type === "order") await pushOrder(item.id);
      else if (item.type === "proof") await pushProof(item.id);
      else if (item.type === "invoice") await pushInvoice(item.id);
    } catch {
      // Re-enqueue with exponential backoff
      const delay = Math.min(
        INITIAL_RETRY_DELAY_MS * Math.pow(2, item.retryCount),
        MAX_RETRY_DELAY_MS,
      );
      enqueueRetry({
        ...item,
        retryCount: item.retryCount + 1,
        nextRetryAt: Date.now() + delay,
      });
    }
  }

  if (retryQueue.length > 0) {
    scheduleRetryProcessing();
  }
}

// ── Proof response polling ──────────────────────────────────────────────────

/** Poll for customer proof responses and apply them locally. */
async function pollProofResponses(): Promise<void> {
  if (!syncEnabled) return;

  try {
    const result = await portalFetch<{ responses: CustomerPortalProofResponse[] }>(
      "GET",
      "/cp/sync/proof-responses",
    );

    if (!result.ok || !result.data?.responses.length) return;

    const tokens: string[] = [];

    for (const response of result.data.responses) {
      // Apply the response to the local database
      await execute(
        `UPDATE design_approvals
         SET status = $1, response_notes = $2, responded_at = $3
         WHERE portal_token = $4 AND status = 'pending'`,
        [
          response.approval_status,
          response.response_notes,
          response.responded_at,
          response.portal_token,
        ],
      );
      tokens.push(response.portal_token);
    }

    // Acknowledge the responses so the cloud stops returning them
    if (tokens.length > 0) {
      await portalFetch("POST", "/cp/sync/proof-responses/ack", { tokens });
    }
  } catch (err: any) {
    console.error("[PortalSync] Proof response poll error:", err.message);
    recordSyncError("portal", err);
  }
}

// ── Full sync (startup recovery) ────────────────────────────────────────────

/** Push all portal-visible records to the cloud. Used on first setup or recovery. */
export async function fullSync(): Promise<{
  orders: number;
  proofs: number;
  invoices: number;
}> {
  const counts = { orders: 0, proofs: 0, invoices: 0 };

  await syncPortalBranding().catch((err: any) => {
    lastError = err.message || "Branding sync failed";
    recordSyncError("portal", err);
  });

  // Sync all orders with portal tokens
  const orders = await query<{ id: number }>(
    `SELECT id FROM orders WHERE portal_token IS NOT NULL AND deleted_at IS NULL`,
  );
  for (const o of orders) {
    const snapshot = await buildOrderSnapshot(o.id);
    if (snapshot) {
      const result = await portalFetch("POST", "/cp/sync/orders", { items: [snapshot] });
      if (result.ok) counts.orders++;
    }
  }

  // Sync all proofs with portal tokens
  const proofs = await query<{ id: number }>(
    `SELECT id FROM design_approvals WHERE portal_token IS NOT NULL`,
  );
  for (const p of proofs) {
    const snapshot = await buildProofSnapshot(p.id);
    if (snapshot) {
      const result = await portalFetch("POST", "/cp/sync/proofs", { items: [snapshot] });
      if (result.ok) counts.proofs++;
    }
  }

  // Sync all invoices with portal tokens
  const invoices = await query<{ id: number }>(
    `SELECT id FROM invoices WHERE portal_token IS NOT NULL AND deleted_at IS NULL`,
  );
  for (const inv of invoices) {
    const snapshot = await buildInvoiceSnapshot(inv.id);
    if (snapshot) {
      const result = await portalFetch("POST", "/cp/sync/invoices", { items: [snapshot] });
      if (result.ok) counts.invoices++;
    }
  }

  lastSyncAt = new Date().toISOString();
  recordSyncOk("portal");
  return counts;
}

// ── Service lifecycle ───────────────────────────────────────────────────────

/** Start the portal sync service (called on app startup if enabled). */
export async function startSync(): Promise<void> {
  const cloudEnabled = await isCloudAuthEnabled();
  const portalSyncSetting = await settingsRepo.get("portal_sync_enabled");

  if (!cloudEnabled || portalSyncSetting === "false") {
    syncEnabled = false;
    return;
  }

  syncEnabled = true;

  await syncPortalBranding().catch((err: any) => {
    lastError = err.message || "Branding sync failed";
    recordSyncError("portal", err);
  });

  // Start proof response polling
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(pollProofResponses, POLL_INTERVAL_MS);

  // Run an initial poll immediately
  pollProofResponses();

  console.log("[PortalSync] Sync service started");
}

/** Stop the portal sync service. */
export function stopSync(): void {
  syncEnabled = false;

  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  retryQueue = [];
  console.log("[PortalSync] Sync service stopped");
}

/** Get the current sync status for the UI. */
export function getSyncStatus(): SyncStatus {
  return {
    enabled: syncEnabled,
    lastSyncAt,
    pendingItems: retryQueue.length,
    lastError,
  };
}
