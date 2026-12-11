/**
 * QuickBooks sync status badge with one-click sync button.
 *
 * Shows the current QB sync state (unsynced / syncing / synced / error)
 * and offers a "Sync to QB" button when the entity hasn't been synced yet,
 * or a "Re-sync" option when it has.
 *
 * Usage:
 *   <QBSyncBadge entityType="customer" entityId={customer.id} />
 *   <QBSyncBadge entityType="invoice" entityId={invoice.id} />
 */

import { useEffect, useState } from "react";
import { RefreshCw, CheckCircle, XCircle, Loader2, ExternalLink } from "lucide-react";
import { customerRepo, invoiceRepo } from "../lib/repositories";
import { syncOneCustomer, syncOneInvoice, isQbConnected } from "../lib/qbSync";
import { HOSTED_SERVICES_ENABLED } from "../lib/featureFlags";


interface QBSyncBadgeProps {
  entityType: "customer" | "invoice";
  entityId: number;
  /** Compact mode: just the badge pill, no sync button (for list rows) */
  compact?: boolean;
  /** Called after a successful sync so the parent can refresh */
  onSynced?: (qbId: string) => void;
}

interface SyncState {
  qb_sync_status: string;
  qb_id: string | null;
  qb_synced_at: string | null;
}

/** QuickBooks sync depends on the hosted OAuth broker; render nothing without it. */
export function QBSyncBadge(props: QBSyncBadgeProps) {
  if (!HOSTED_SERVICES_ENABLED) return null;
  return <HostedQBSyncBadge {...props} />;
}

function HostedQBSyncBadge({ entityType, entityId, compact, onSynced }: QBSyncBadgeProps) {
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {

    let cancelled = false;
    (async () => {
      try {
        const [state, qbOk] = await Promise.all([
          entityType === "customer"
            ? customerRepo.getQbSyncStatus(entityId)
            : invoiceRepo.getQbSyncStatus(entityId),
          isQbConnected(),
        ]);
        if (cancelled) return;
        setSyncState(state ?? { qb_sync_status: "unsynced", qb_id: null, qb_synced_at: null });
        setConnected(qbOk);
        setVisible(true);
      } catch {
        // QB columns may not exist yet (migration not run) — hide silently
      }
    })();
    return () => { cancelled = true; };
  }, [entityType, entityId]);

  if (!visible) return null;

  const status = syncState?.qb_sync_status || "unsynced";
  const isSynced = status === "synced" && syncState?.qb_id;

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const qbId = entityType === "customer"
        ? await syncOneCustomer(entityId)
        : await syncOneInvoice(entityId);
      setSyncState({ qb_sync_status: "synced", qb_id: qbId, qb_synced_at: new Date().toISOString() });
      onSynced?.(qbId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
      setSyncState((prev) => prev ? { ...prev, qb_sync_status: "error" } : prev);
    } finally {
      setSyncing(false);
    }
  };

  // Badge pill
  const badge = (
    <span
      className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium ${
        isSynced
          ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300"
          : status === "error"
            ? "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300"
            : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400"
      }`}
      title={
        isSynced
          ? `Synced to QB (ID: ${syncState.qb_id}) on ${syncState.qb_synced_at ? new Date(syncState.qb_synced_at).toLocaleString() : "unknown"}`
          : status === "error"
            ? `Sync error: ${error || "unknown"}`
            : "Not synced to QuickBooks"
      }
    >
      {syncing ? (
        <Loader2 size={10} className="animate-spin" />
      ) : isSynced ? (
        <CheckCircle size={10} />
      ) : status === "error" ? (
        <XCircle size={10} />
      ) : null}
      {isSynced ? "QB Synced" : status === "error" ? "QB Error" : "QB Unsynced"}
    </span>
  );

  if (compact) return badge;

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {badge}

      {connected && (
        <button
          onClick={handleSync}
          disabled={syncing}
          className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded border border-border hover:bg-surface-alt transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {syncing ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <RefreshCw size={12} />
          )}
          {isSynced ? "Re-sync" : "Sync to QB"}
        </button>
      )}

      {isSynced && syncState?.qb_id && (
        <a
          href={`https://app.qbo.intuit.com/app/${entityType === "customer" ? "customerdetail" : "invoice"}?nameId=${syncState.qb_id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-primary hover:text-primary-hover"
          title="View in QuickBooks Online"
        >
          <ExternalLink size={10} />
          View in QB
        </a>
      )}

      {error && (
        <span className="text-xs text-red-600 dark:text-red-400">{error}</span>
      )}
    </div>
  );
}
