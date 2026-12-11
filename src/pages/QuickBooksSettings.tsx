import { useEffect, useState, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft, RefreshCw, Link2, Unlink, CheckCircle, XCircle, AlertCircle,
  Clock, Building2, ArrowUpRight, Loader2,
} from "lucide-react";
import { settingsRepo } from "../lib/repositories";
import { getToken } from "../lib/cloudAuthClient";
import { getHostedApiEndpoint } from "../lib/hostedServiceConfig";

// ── Types ──────────────────────────────────────────────────────────────────

interface QBStatus {
  connected: boolean;
  configured: boolean;
  status?: "active" | "disconnected" | "error";
  companyName?: string;
  realmId?: string;
  lastSyncAt?: string;
  connectedAt?: string;
  errorMessage?: string;
}

interface SyncResult {
  synced: number;
  failed: number;
  results: Array<{
    id: number;
    qbId: string | null;
    status: string;
    error?: string;
  }>;
}

interface SyncHistoryEntry {
  id: number;
  entity_type: string;
  local_id: number;
  qb_id: string | null;
  operation: string;
  status: string;
  error_message: string | null;
  synced_at: string;
}

// ── API Helpers ──────────────────────────────────────────────────────────────

async function qbFetch(path: string, options?: RequestInit): Promise<Response> {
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

// ── Component ────────────────────────────────────────────────────────────────

export default function QuickBooksSettings() {
  const [status, setStatus] = useState<QBStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [history, setHistory] = useState<SyncHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoSync, setAutoSync] = useState(false);
  const [syncInterval, setSyncInterval] = useState("2");
  const autoSyncTimerRef = useRef<number | undefined>(undefined);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await qbFetch("/qb/status");
      if (res.ok) {
        setStatus(await res.json());
      } else if (res.status === 403) {
        setStatus({ connected: false, configured: false });
      } else {
        setError("Failed to check QuickBooks status");
      }
    } catch {
      setError("Cannot connect to cloud backend");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await qbFetch("/qb/sync/history?limit=20");
      if (res.ok) {
        const data = await res.json();
        setHistory(data.entries);
      }
    } catch { /* ignore */ }
    setHistoryLoading(false);
  }, []);

  useEffect(() => {
    fetchStatus();
    fetchHistory();
    // Load auto-sync settings
    (async () => {
      const enabled = await settingsRepo.get("qb_auto_sync_enabled");
      const interval = await settingsRepo.get("qb_auto_sync_interval_hours");
      setAutoSync(enabled === "true");
      if (interval) setSyncInterval(interval);
    })();

    return () => {
      if (autoSyncTimerRef.current) clearInterval(autoSyncTimerRef.current);
    };
  }, [fetchStatus, fetchHistory]);

  const handleConnect = async () => {
    try {
      const [endpoint, token] = await Promise.all([getHostedApiEndpoint(), getToken()]);
      if (!endpoint) {
        setError("Configure hosted services in Settings before connecting QuickBooks");
        return;
      }
      if (!token) {
        setError("Please connect your hosted-services account first");
        return;
      }
      // Open browser to OAuth flow
      const url = `${endpoint}/qb/auth/connect?license_token=${encodeURIComponent(token)}`;
      window.open(url, "_blank");

      // Poll for connection status after redirect
      const pollInterval = setInterval(async () => {
        try {
          const res = await qbFetch("/qb/status");
          if (res.ok) {
            const data = await res.json();
            if (data.connected) {
              setStatus(data);
              clearInterval(pollInterval);
            }
          }
        } catch { /* keep polling */ }
      }, 3000);

      // Stop polling after 2 minutes
      setTimeout(() => clearInterval(pollInterval), 120_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start connection");
    }
  };

  const handleDisconnect = async () => {
    try {
      const res = await qbFetch("/qb/auth/disconnect", { method: "POST" });
      if (res.ok) {
        setStatus({ connected: false, configured: true });
        setSyncResult(null);
      } else {
        setError("Failed to disconnect");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Disconnect failed");
    }
  };

  const handleSyncAll = async () => {
    setSyncing(true);
    setSyncResult(null);
    setError(null);

    try {
      const { customerRepo, invoiceRepo } = await import("../lib/repositories");

      // Sync customers first
      const customers = await customerRepo.getAll();
      const customerPayloads = customers.map((c) => ({
        id: c.id,
        name: c.name,
        company: c.company || null,
        email: c.email || null,
        phone: c.phone || null,
        address: c.address || null,
      }));

      let totalSynced = 0;
      let totalFailed = 0;

      if (customerPayloads.length > 0) {
        for (let i = 0; i < customerPayloads.length; i += 50) {
          const batch = customerPayloads.slice(i, i + 50);
          const res = await qbFetch("/qb/sync/customers", {
            method: "POST",
            body: JSON.stringify({ customers: batch }),
          });
          if (res.ok) {
            const data: SyncResult = await res.json();
            totalSynced += data.synced;
            totalFailed += data.failed;

            for (const r of data.results) {
              if (r.status === "success" && r.qbId) {
                await customerRepo.updateQbSync(r.id, "synced", r.qbId, new Date().toISOString());
              }
            }
          }
        }
      }

      // Then sync invoices — fetch full invoice records via getById()
      const invoiceList = await invoiceRepo.getAll();
      for (let i = 0; i < invoiceList.length; i += 50) {
        const batch = invoiceList.slice(i, i + 50);
        const invoicePayloads = await Promise.all(
          batch.map(async (listItem) => {
            const inv = await invoiceRepo.getById(listItem.id);
            if (!inv) return null;
            const lineItems = await invoiceRepo.getLineItems(inv.id);
            const customer = customers.find((c) => c.id === inv.customer_id);
            return {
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
              line_items: lineItems.map((li) => ({
                description: li.description,
                quantity: li.quantity,
                unit_price: li.unit_price,
                amount: li.amount,
              })),
            };
          }),
        );

        const validPayloads = invoicePayloads.filter(Boolean);
        const res = await qbFetch("/qb/sync/invoices", {
          method: "POST",
          body: JSON.stringify({ invoices: validPayloads }),
        });
        if (res.ok) {
          const data: SyncResult = await res.json();
          totalSynced += data.synced;
          totalFailed += data.failed;

          for (const r of data.results) {
            if (r.status === "success" && r.qbId) {
              await invoiceRepo.updateQbSync(r.id, "synced", r.qbId, new Date().toISOString());
            }
          }
        }
      }

      setSyncResult({ synced: totalSynced, failed: totalFailed, results: [] });
      fetchHistory();
      fetchStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const handleAutoSyncChange = async (enabled: boolean) => {
    setAutoSync(enabled);
    await settingsRepo.set("qb_auto_sync_enabled", enabled ? "true" : "false");
  };

  const handleIntervalChange = async (hours: string) => {
    setSyncInterval(hours);
    await settingsRepo.set("qb_auto_sync_interval_hours", hours);
  };

  const isConnected = status?.connected && status.status === "active";

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          to="/settings"
          className="text-muted hover:text-foreground transition-colors"
        >
          <ArrowLeft size={20} />
        </Link>
        <div>
          <h1 className="text-2xl font-bold">QuickBooks Integration</h1>
          <p className="text-sm text-muted mt-0.5">
            Sync invoices and customers to QuickBooks Online
          </p>
        </div>
      </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 rounded-lg px-4 py-3 flex items-center gap-2">
            <AlertCircle size={16} className="text-red-400 shrink-0" />
            <span className="text-sm text-red-300">{error}</span>
            <button
              onClick={() => setError(null)}
              className="ml-auto text-red-400 hover:text-red-300"
            >
              &times;
            </button>
          </div>
        )}

        {/* Connection Card */}
        <div className="bg-surface rounded-lg border border-border p-6">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Building2 size={18} className="text-primary" />
            Connection
          </h2>

          {loading ? (
            <div className="flex items-center gap-2 text-muted">
              <Loader2 size={16} className="animate-spin" />
              Checking connection status...
            </div>
          ) : !status?.configured ? (
            <div className="text-muted text-sm">
              QuickBooks integration is not configured on the server.
              Contact your administrator to set up QBO credentials.
            </div>
          ) : isConnected ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <CheckCircle size={20} className="text-green-400 mt-0.5" />
                <div>
                  <p className="font-medium text-green-300">Connected</p>
                  <p className="text-sm text-muted">
                    Company: <span className="text-foreground">{status.companyName || "—"}</span>
                  </p>
                  {status.lastSyncAt && (
                    <p className="text-sm text-muted">
                      Last sync: {new Date(status.lastSyncAt).toLocaleString()}
                    </p>
                  )}
                  {status.connectedAt && (
                    <p className="text-sm text-muted">
                      Connected since: {new Date(status.connectedAt).toLocaleDateString()}
                    </p>
                  )}
                </div>
              </div>
              <button
                onClick={handleDisconnect}
                className="flex items-center gap-2 px-3 py-1.5 text-sm border border-red-500/30 text-red-400 rounded hover:bg-red-500/10 transition-colors"
              >
                <Unlink size={14} />
                Disconnect
              </button>
            </div>
          ) : status.status === "error" || status.status === "disconnected" ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <XCircle size={20} className="text-red-400 mt-0.5" />
                <div>
                  <p className="font-medium text-red-300">
                    {status.status === "error" ? "Connection Error" : "Disconnected"}
                  </p>
                  {status.errorMessage && (
                    <p className="text-sm text-muted">{status.errorMessage}</p>
                  )}
                </div>
              </div>
              <button
                onClick={handleConnect}
                className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded hover:bg-primary/90 transition-colors text-sm"
              >
                <Link2 size={14} />
                Reconnect QuickBooks
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-muted">
                Connect your QuickBooks Online account to automatically sync invoices,
                customers, and payments. One-way sync: Aimbroidery is the source of truth.
              </p>
              <button
                onClick={handleConnect}
                className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded hover:bg-primary/90 transition-colors text-sm"
              >
                <Link2 size={14} />
                Connect QuickBooks
                <ArrowUpRight size={12} className="opacity-60" />
              </button>
            </div>
          )}
        </div>

        {/* Sync Controls — only show when connected */}
        {isConnected && (
          <div className="bg-surface rounded-lg border border-border p-6">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <RefreshCw size={18} className="text-primary" />
              Sync
            </h2>

            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <button
                  onClick={handleSyncAll}
                  disabled={syncing}
                  className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded hover:bg-primary/90 transition-colors text-sm disabled:opacity-50"
                >
                  {syncing ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <RefreshCw size={14} />
                  )}
                  {syncing ? "Syncing..." : "Sync All to QuickBooks"}
                </button>
              </div>

              {syncResult && (
                <div className={`rounded-lg px-4 py-3 text-sm ${
                  syncResult.failed > 0
                    ? "bg-yellow-500/10 border border-yellow-500/30 text-yellow-300"
                    : "bg-green-500/10 border border-green-500/30 text-green-300"
                }`}>
                  Synced {syncResult.synced} item{syncResult.synced !== 1 ? "s" : ""}
                  {syncResult.failed > 0 && `, ${syncResult.failed} failed`}
                </div>
              )}

              {/* Auto-sync toggle */}
              <div className="border-t border-border pt-4 space-y-3">
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSync}
                    onChange={(e) => handleAutoSyncChange(e.target.checked)}
                    className="rounded border-border"
                  />
                  <span className="text-sm">Enable automatic sync</span>
                </label>

                {autoSync && (
                  <div className="flex items-center gap-2 ml-8">
                    <span className="text-sm text-muted">Every</span>
                    <select
                      value={syncInterval}
                      onChange={(e) => handleIntervalChange(e.target.value)}
                      className="bg-surface-alt border border-border rounded px-2 py-1 text-sm"
                    >
                      <option value="1">1 hour</option>
                      <option value="2">2 hours</option>
                      <option value="4">4 hours</option>
                      <option value="8">8 hours</option>
                    </select>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Sync History */}
        {isConnected && (
          <div className="bg-surface rounded-lg border border-border p-6">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <Clock size={18} className="text-primary" />
              Sync History
            </h2>

            {historyLoading ? (
              <div className="text-sm text-muted flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" /> Loading...
              </div>
            ) : history.length === 0 ? (
              <p className="text-sm text-muted">No sync history yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted border-b border-border">
                      <th className="pb-2 pr-4">Time</th>
                      <th className="pb-2 pr-4">Type</th>
                      <th className="pb-2 pr-4">Operation</th>
                      <th className="pb-2 pr-4">Status</th>
                      <th className="pb-2">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((entry) => (
                      <tr key={entry.id} className="border-b border-border/50">
                        <td className="py-2 pr-4 text-muted whitespace-nowrap">
                          {new Date(entry.synced_at).toLocaleString()}
                        </td>
                        <td className="py-2 pr-4 capitalize">{entry.entity_type}</td>
                        <td className="py-2 pr-4 capitalize">{entry.operation}</td>
                        <td className="py-2 pr-4">
                          <span className={`inline-flex items-center gap-1 ${
                            entry.status === "success" ? "text-green-400" :
                            entry.status === "error" ? "text-red-400" : "text-yellow-400"
                          }`}>
                            {entry.status === "success" ? <CheckCircle size={12} /> :
                             entry.status === "error" ? <XCircle size={12} /> :
                             <AlertCircle size={12} />}
                            {entry.status}
                          </span>
                        </td>
                        <td className="py-2 text-muted text-xs truncate max-w-xs">
                          {entry.error_message || (entry.qb_id ? `QB ID: ${entry.qb_id}` : "—")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
  );
}
