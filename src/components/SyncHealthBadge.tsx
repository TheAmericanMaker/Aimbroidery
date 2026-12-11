/**
 * SyncHealthBadge.tsx — Header badge that surfaces failing background syncs.
 *
 * Listens to `useSyncHealthStore`. Renders nothing while all kinds are OK.
 * When any kind is in `error`, renders a warning button with the error
 * count. Clicking opens a dropdown listing each kind, its status, and the
 * last error message — giving the owner a path to diagnose "why didn't
 * that order sync?" without digging through the developer console.
 *
 * Intentionally minimal: this is a diagnostic surface, not a full
 * notifications UI. See docs/AUDIT-2026-04-22.md §3.
 */

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, Circle, X } from "lucide-react";
import {
  clearSyncHealth,
  SYNC_KIND_LABELS,
  useSyncErrorCount,
  useSyncHealthEntries,
  type SyncKind,
  type SyncStatus,
} from "../lib/syncHealth";

function relativeTime(at: number): string {
  const ms = Date.now() - at;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.round(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

function statusIcon(status: SyncStatus) {
  if (status === "error") {
    return <AlertTriangle size={14} className="text-red-500" />;
  }
  if (status === "ok") {
    return <CheckCircle size={14} className="text-green-500" />;
  }
  return <Circle size={14} className="text-text-muted" />;
}

export function SyncHealthBadge() {
  const errorCount = useSyncErrorCount();
  const entries = useSyncHealthEntries();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  if (errorCount === 0) return null;

  // Show errors first, then unknown, then ok. Within each group, most
  // recent changes first.
  const sorted = [...entries].sort((a, b) => {
    const rank = (s: SyncStatus) =>
      s === "error" ? 0 : s === "unknown" ? 1 : 2;
    const diff = rank(a.status) - rank(b.status);
    if (diff !== 0) return diff;
    return b.changedAt - a.changedAt;
  });

  return (
    <div className="fixed top-3 right-4 z-40" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 shadow-sm cursor-pointer"
        title={`${errorCount} background task${errorCount === 1 ? "" : "s"} failing`}
        aria-label="Sync health warnings"
      >
        <AlertTriangle size={14} />
        <span>{errorCount}</span>
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-lg border border-border bg-surface shadow-lg z-50">
          <div className="flex items-center justify-between px-3 py-2 border-b border-border">
            <span className="text-sm font-medium">Background sync health</span>
            <button
              onClick={() => setOpen(false)}
              className="text-text-muted hover:text-text cursor-pointer"
              aria-label="Close"
            >
              <X size={14} />
            </button>
          </div>
          <ul className="divide-y divide-border max-h-96 overflow-y-auto">
            {sorted.map((e) => (
              <li key={e.kind} className="px-3 py-2 flex items-start gap-2">
                <div className="pt-0.5">{statusIcon(e.status)}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">
                      {SYNC_KIND_LABELS[e.kind as SyncKind]}
                    </span>
                    <span className="text-xs text-text-muted whitespace-nowrap">
                      {relativeTime(e.changedAt)}
                    </span>
                  </div>
                  {e.status === "error" && e.message && (
                    <p className="text-xs text-red-600 break-words mt-0.5">
                      {e.message}
                    </p>
                  )}
                  {e.status === "ok" && (
                    <p className="text-xs text-text-muted mt-0.5">
                      Last sync succeeded
                    </p>
                  )}
                  {e.status === "unknown" && (
                    <p className="text-xs text-text-muted mt-0.5">
                      Not run this session
                    </p>
                  )}
                </div>
                {e.status === "error" && (
                  <button
                    onClick={() => clearSyncHealth(e.kind)}
                    className="text-xs text-text-muted hover:text-text underline cursor-pointer"
                    title="Dismiss this warning"
                  >
                    dismiss
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
