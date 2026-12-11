/**
 * Shared QuickBooks sync utilities.
 *
 * Provides qbFetch (authenticated requests to the cloud backend's QB routes)
 * and single-entity sync helpers that can be called from detail pages,
 * the bulk sync page, and the auto-sync timer.
 */

import { settingsRepo, customerRepo, invoiceRepo } from "./repositories";
import { getToken } from "./cloudAuthClient";
import { getHostedApiEndpoint } from "./hostedServiceConfig";

import { recordSyncError, recordSyncOk } from "./syncHealth";

// ── Types ──────────────────────────────────────────────────────────────────

export interface QBSyncResult {
  synced: number;
  failed: number;
  results: Array<{
    id: number;
    qbId: string | null;
    status: string;
    error?: string;
  }>;
}

export interface QBStatus {
  connected: boolean;
  configured: boolean;
  status?: "active" | "disconnected" | "error";
  companyName?: string;
  realmId?: string;
  lastSyncAt?: string;
  connectedAt?: string;
  errorMessage?: string;
}

// ── API Helpers ────────────────────────────────────────────────────────────

export async function qbFetch(path: string, options?: RequestInit): Promise<Response> {
  const [endpoint, token] = await Promise.all([getHostedApiEndpoint(), getToken()]);
  if (!endpoint) throw new Error("Hosted services are not configured");
  if (!token) throw new Error("Not authenticated with cloud backend");

  return fetch(`${endpoint}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options?.headers ?? {}),
    },
  });
}

// ── Connection Status ──────────────────────────────────────────────────────

export async function getQbConnectionStatus(): Promise<QBStatus> {
  try {
    const res = await qbFetch("/qb/status");
    if (res.ok) return await res.json();
    if (res.status === 403) return { connected: false, configured: false };
    return { connected: false, configured: false };
  } catch {
    return { connected: false, configured: false };
  }
}

export async function isQbConnected(): Promise<boolean> {
  const status = await getQbConnectionStatus();
  return status.connected && status.status === "active";
}

// ── Single-Entity Sync ─────────────────────────────────────────────────────

/**
 * Sync a single customer to QuickBooks Online.
 * Updates the local qb_sync_status, qb_id, and qb_synced_at on success.
 * Returns the QB ID on success, or throws on failure.
 */
export async function syncOneCustomer(customerId: number): Promise<string> {
  const customer = await customerRepo.getById(customerId);
  if (!customer) throw new Error("Customer not found");

  const payload = {
    id: customer.id,
    name: customer.name,
    company: customer.company || null,
    email: customer.email || null,
    phone: customer.phone || null,
    address: customer.address || null,
  };

  const res = await qbFetch("/qb/sync/customers", {
    method: "POST",
    body: JSON.stringify({ customers: [payload] }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Sync failed (HTTP ${res.status})`);
  }

  const data: QBSyncResult = await res.json();
  const result = data.results[0];

  if (!result || result.status !== "success" || !result.qbId) {
    throw new Error(result?.error || "Sync failed — no QB ID returned");
  }

  await customerRepo.updateQbSync(customerId, "synced", result.qbId, new Date().toISOString());
  return result.qbId;
}

/**
 * Sync a single invoice (and its line items) to QuickBooks Online.
 * The invoice's customer must already be synced.
 * Updates the local qb_sync_status, qb_id, and qb_synced_at on success.
 */
export async function syncOneInvoice(invoiceId: number): Promise<string> {
  const inv = await invoiceRepo.getById(invoiceId);
  if (!inv) throw new Error("Invoice not found");

  // Get customer name for the payload
  const customer = await customerRepo.getById(inv.customer_id);
  const lineItems = await invoiceRepo.getLineItems(invoiceId);

  const payload = {
    id: inv.id,
    invoice_number: inv.invoice_number,
    customer_id: inv.customer_id,
    customer_name: customer?.name || "Unknown",
    status: inv.status,
    subtotal: inv.subtotal,
    tax_rate: inv.tax_rate,
    tax_amount: inv.tax_amount,
    discount: inv.discount || 0,
    total: inv.total,
    issue_date: inv.issue_date || null,
    due_date: inv.due_date || null,
    paid_date: inv.paid_date || null,
    payment_method: inv.payment_method || null,
    notes: inv.notes || null,
    line_items: lineItems.map((li: { description: string; quantity: number; unit_price: number; amount: number }) => ({
      description: li.description,
      quantity: li.quantity,
      unit_price: li.unit_price,
      amount: li.amount,
    })),
  };

  const res = await qbFetch("/qb/sync/invoices", {
    method: "POST",
    body: JSON.stringify({ invoices: [payload] }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Sync failed (HTTP ${res.status})`);
  }

  const data: QBSyncResult = await res.json();
  const result = data.results[0];

  if (!result || result.status !== "success" || !result.qbId) {
    throw new Error(result?.error || "Sync failed — no QB ID returned");
  }

  await invoiceRepo.updateQbSync(invoiceId, "synced", result.qbId, new Date().toISOString());
  return result.qbId;
}

// ── Background Auto-Sync ───────────────────────────────────────────────────

let autoSyncTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Start the background QB auto-sync timer.
 * Reads the interval from settings and syncs all unsynced customers + invoices
 * when QB is connected and auto-sync is enabled.
 *
 * Called once from App.tsx on boot. Safe to call multiple times (idempotent).
 */
export async function startQbAutoSync(): Promise<void> {
  if (autoSyncTimer) return; // already running

  const enabled = await settingsRepo.get("qb_auto_sync_enabled");
  if (enabled !== "true") return;

  const intervalStr = await settingsRepo.get("qb_auto_sync_interval_hours");
  const hours = parseInt(intervalStr || "2", 10);
  const intervalMs = hours * 60 * 60 * 1000;

  const logAutoSyncError = (err: unknown) => {
    console.error(err);
    recordSyncError("qb", err);
  };

  // Run the first sync check after a short delay (don't block boot)
  setTimeout(() => runAutoSync().catch(logAutoSyncError), 30_000);

  autoSyncTimer = setInterval(() => {
    runAutoSync().catch(logAutoSyncError);
  }, intervalMs);
}

export function stopQbAutoSync(): void {
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
}

async function runAutoSync(): Promise<void> {
  // Re-check settings in case user toggled while timer was running
  const enabled = await settingsRepo.get("qb_auto_sync_enabled");
  if (enabled !== "true") return;

  const connected = await isQbConnected();
  if (!connected) return;

  let anyFailed = false;

  // Sync all unsynced customers
  const customers = await customerRepo.getAll();
  for (const c of customers) {
    const qbState = await customerRepo.getQbSyncStatus(c.id);
    if (qbState?.qb_sync_status === "synced") continue;
    try {
      await syncOneCustomer(c.id);
    } catch (err) {
      // Individual failures are logged server-side in sync_log — continue with others
      anyFailed = true;
    }
  }

  // Sync all unsynced invoices
  const invoices = await invoiceRepo.getAll();
  for (const inv of invoices) {
    const qbState = await invoiceRepo.getQbSyncStatus(inv.id);
    if (qbState?.qb_sync_status === "synced") continue;
    try {
      await syncOneInvoice(inv.id);
    } catch (err) {
      // Continue — dependency errors (customer not synced) will resolve on next cycle
      anyFailed = true;
    }
  }

  if (anyFailed) {
    recordSyncError(
      "qb",
      "One or more QuickBooks records failed to sync. See sync_log for details.",
    );
  } else {
    recordSyncOk("qb");
  }
}
