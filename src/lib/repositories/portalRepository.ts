import { query, execute } from "../database";

// ---------------------------------------------------------------------------
// Token types
// ---------------------------------------------------------------------------
export type PortalEntityType = "order" | "invoice" | "proof" | "dashboard";

export interface PortalToken {
  id: number;
  token: string;
  entity_type: PortalEntityType;
  entity_id: number | null;
  expires_at: string | null;
  revoked: number;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Token CRUD
// ---------------------------------------------------------------------------

/** Generate a cryptographically random 24-char hex token */
function generateToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Default token lifetime (days) when the caller doesn't supply an explicit
 * `expiresAt`. Keeps public portal links from being open-ended. Overridable
 * via the `portal_token_lifetime_days` setting.
 *
 * Reduced from 90 to 14 per AUDIT-2026-04-22.md §2 — 90 days is a long time
 * for a bearer token to stay valid if a customer's email is compromised.
 * Dashboard tokens are exempt (see `createToken`).
 */
const DEFAULT_TOKEN_LIFETIME_DAYS = 14;

/**
 * Compute SHA-256 of `input` as lowercase hex. Used for storing the owner
 * dashboard token as a hash so a leaked DB file doesn't hand over portal
 * access. The Rust side does the same hashing on the incoming URL token and
 * compares against the hex stored here.
 */
async function sha256Hex(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Compute an ISO expiry `lifetimeDays` days from now. */
function computeDefaultExpiry(lifetimeDays: number): string {
  const expiresMs = Date.now() + lifetimeDays * 24 * 60 * 60 * 1000;
  return new Date(expiresMs).toISOString();
}

/** Create a token for an entity. Returns the generated token string. */
export async function createToken(
  entityType: PortalEntityType,
  entityId: number | null,
  expiresAt?: string
): Promise<string> {
  const token = generateToken();

  // Dashboard tokens are long-lived (owner's personal link) and stay NULL.
  // Customer-facing tokens (order/invoice/proof) default to a bounded lifetime
  // if no explicit expiry was supplied, so leaked links stop working eventually.
  let resolvedExpiry = expiresAt ?? null;
  if (!resolvedExpiry && entityType !== "dashboard") {
    const settingRows = await query<{ value: string }>(
      `SELECT value FROM settings WHERE key = 'portal_token_lifetime_days'`,
      []
    );
    const days = settingRows[0]?.value
      ? Math.max(1, parseInt(settingRows[0].value, 10) || DEFAULT_TOKEN_LIFETIME_DAYS)
      : DEFAULT_TOKEN_LIFETIME_DAYS;
    resolvedExpiry = computeDefaultExpiry(days);
  }

  await execute(
    `INSERT INTO portal_tokens (token, entity_type, entity_id, expires_at) VALUES ($1, $2, $3, $4)`,
    [token, entityType, entityId, resolvedExpiry]
  );

  // Also store on the entity row for quick lookup
  if (entityType === "order" && entityId) {
    await execute(`UPDATE orders SET portal_token = $1 WHERE id = $2`, [token, entityId]);
  } else if (entityType === "invoice" && entityId) {
    await execute(`UPDATE invoices SET portal_token = $1 WHERE id = $2`, [token, entityId]);
  } else if (entityType === "proof" && entityId) {
    await execute(`UPDATE design_approvals SET portal_token = $1 WHERE id = $2`, [token, entityId]);
  }

  return token;
}

/** Find a valid (non-expired, non-revoked) token */
export async function findValidToken(token: string): Promise<PortalToken | null> {
  const rows = await query<PortalToken>(
    `SELECT * FROM portal_tokens WHERE token = $1 AND revoked = 0`,
    [token]
  );
  if (rows.length === 0) return null;
  const t = rows[0];
  // Check expiration
  if (t.expires_at && new Date(t.expires_at) < new Date()) return null;
  return t;
}

/** Revoke a token */
export async function revokeToken(token: string): Promise<void> {
  await execute(`UPDATE portal_tokens SET revoked = 1 WHERE token = $1`, [token]);
}

/** Get all active tokens for an entity */
export async function getTokensForEntity(
  entityType: PortalEntityType,
  entityId: number
): Promise<PortalToken[]> {
  return query<PortalToken>(
    `SELECT * FROM portal_tokens WHERE entity_type = $1 AND entity_id = $2 AND revoked = 0 ORDER BY created_at DESC`,
    [entityType, entityId]
  );
}

/** Get the existing token string for an order, or create one */
export async function getOrCreateOrderToken(orderId: number): Promise<string> {
  const rows = await query<{ portal_token: string | null }>(
    `SELECT portal_token FROM orders WHERE id = $1`,
    [orderId]
  );
  if (rows[0]?.portal_token) return rows[0].portal_token;
  return createToken("order", orderId);
}

/** Get the existing token string for an invoice, or create one */
export async function getOrCreateInvoiceToken(invoiceId: number): Promise<string> {
  const rows = await query<{ portal_token: string | null }>(
    `SELECT portal_token FROM invoices WHERE id = $1`,
    [invoiceId]
  );
  if (rows[0]?.portal_token) return rows[0].portal_token;
  return createToken("invoice", invoiceId);
}

/** Get the existing token string for a proof, or create one */
export async function getOrCreateProofToken(approvalId: number): Promise<string> {
  const rows = await query<{ portal_token: string | null }>(
    `SELECT portal_token FROM design_approvals WHERE id = $1`,
    [approvalId]
  );
  if (rows[0]?.portal_token) return rows[0].portal_token;
  return createToken("proof", approvalId);
}

/**
 * Get or create the owner dashboard token (stored in settings).
 *
 * Storage model (see AUDIT-2026-04-22.md §2):
 *   * `portal_owner_token`       — plaintext, used by the UI for display so
 *                                  the owner can copy the dashboard URL.
 *   * `portal_owner_token_hash`  — SHA-256 hex of the token. Used by the
 *                                  Rust portal handler for comparison; a
 *                                  leaked DB file still hands over the
 *                                  plaintext, but the hash is the canonical
 *                                  auth source and is the first step toward
 *                                  a "show-once" flow.
 *
 * On legacy installs where only the plaintext exists, this function
 * transparently backfills the hash. On a fresh install it mints both.
 */
export async function getOrCreateDashboardToken(): Promise<string> {
  const rows = await query<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE key IN ('portal_owner_token', 'portal_owner_token_hash')`,
    []
  );
  const byKey: Record<string, string | undefined> = {};
  for (const row of rows) byKey[row.key] = row.value;

  const existingPlaintext = byKey["portal_owner_token"];
  const existingHash = byKey["portal_owner_token_hash"];

  if (existingPlaintext) {
    // Migration: if this install predates the hashing change, derive and
    // store the hash so the Rust comparison path can switch over.
    if (!existingHash) {
      const hash = await sha256Hex(existingPlaintext);
      await execute(
        `UPDATE settings SET value = $1 WHERE key = 'portal_owner_token_hash'`,
        [hash]
      );
    }
    return existingPlaintext;
  }

  // Fresh install — no token yet. Mint one.
  return rotateDashboardToken();
}

/**
 * Generate a new owner dashboard token, replacing any existing one.
 *
 * Returns the plaintext token. After this call the previous URL is dead
 * (both the plaintext setting and its hash are overwritten). The caller
 * should display the returned value to the owner so they can save it; the
 * same plaintext remains recoverable via `getOrCreateDashboardToken` until
 * the next rotate.
 */
export async function rotateDashboardToken(): Promise<string> {
  const token = generateToken();
  const hash = await sha256Hex(token);

  await execute(
    `INSERT INTO portal_tokens (token, entity_type, entity_id) VALUES ($1, 'dashboard', NULL)`,
    [token]
  );
  await execute(
    `UPDATE settings SET value = $1 WHERE key = 'portal_owner_token'`,
    [token]
  );
  await execute(
    `UPDATE settings SET value = $1 WHERE key = 'portal_owner_token_hash'`,
    [hash]
  );

  return token;
}
