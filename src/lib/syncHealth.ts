/**
 * syncHealth.ts — Lightweight health tracker for background / sync tasks.
 *
 * Several parts of the app (portal sync, QuickBooks sync, credential vault
 * sync, automation engine, startup tasks) traditionally logged errors with
 * `console.error` and kept running. Customers saw an app that looked
 * healthy while work was silently failing in the background — for example,
 * an order never pushed to the customer portal, or an automation email
 * never sent.
 *
 * This module is the single place those silent failures are now recorded.
 * The UI observes the store via `useSyncHealthStore` and surfaces a badge
 * when anything is in an `error` state; clicking the badge shows the
 * per-kind status and last error message.
 *
 * Call `recordSyncError(kind, err)` in any `.catch(...)` block that was
 * previously console-only. Call `recordSyncOk(kind)` on the happy path so
 * an intermittent error clears itself.
 *
 * See docs/AUDIT-2026-04-22.md §3 "Silent failures".
 */

import { create } from "zustand";

export type SyncKind =
  | "portal"
  | "qb"
  | "vault"
  | "automation"
  | "startup"
  | "backup"
  | "cloudBackup";

export type SyncStatus = "ok" | "error" | "unknown";

export interface SyncHealthEntry {
  kind: SyncKind;
  status: SyncStatus;
  /** Human-readable error message when status === 'error'. */
  message?: string;
  /** Epoch ms when this entry last transitioned into its current status. */
  changedAt: number;
  /** Last time this kind reported OK. Used for "last success" display. */
  lastOkAt?: number;
}

const KINDS: SyncKind[] = [
  "portal",
  "qb",
  "vault",
  "automation",
  "startup",
  "backup",
  "cloudBackup",
];

function defaultEntries(): Record<SyncKind, SyncHealthEntry> {
  const now = Date.now();
  return KINDS.reduce(
    (acc, k) => {
      acc[k] = { kind: k, status: "unknown", changedAt: now };
      return acc;
    },
    {} as Record<SyncKind, SyncHealthEntry>,
  );
}

interface SyncHealthState {
  entries: Record<SyncKind, SyncHealthEntry>;
  record: (kind: SyncKind, status: SyncStatus, message?: string) => void;
  clear: (kind: SyncKind) => void;
}

export const useSyncHealthStore = create<SyncHealthState>((set) => ({
  entries: defaultEntries(),
  record: (kind, status, message) =>
    set((state) => {
      const prev = state.entries[kind];
      const now = Date.now();
      return {
        entries: {
          ...state.entries,
          [kind]: {
            kind,
            status,
            message: status === "error" ? message : undefined,
            changedAt: now,
            lastOkAt: status === "ok" ? now : prev.lastOkAt,
          },
        },
      };
    }),
  clear: (kind) =>
    set((state) => ({
      entries: {
        ...state.entries,
        [kind]: { kind, status: "unknown", changedAt: Date.now() },
      },
    })),
}));

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/**
 * Record a sync error. Safe to call from anywhere (no side effects beyond
 * the store update). Pair with `recordSyncOk` on the happy path so
 * recoverable failures clear the badge.
 */
export function recordSyncError(kind: SyncKind, err: unknown): void {
  useSyncHealthStore.getState().record(kind, "error", errorMessage(err));
}

/** Record that a sync kind has completed successfully. */
export function recordSyncOk(kind: SyncKind): void {
  useSyncHealthStore.getState().record(kind, "ok");
}

/** Reset a kind back to 'unknown'. Use when the user manually acknowledges. */
export function clearSyncHealth(kind: SyncKind): void {
  useSyncHealthStore.getState().clear(kind);
}

/**
 * Observable count of kinds currently in error state. Useful for rendering
 * a badge in the layout.
 *
 * Selector returns a primitive (number), which is reference-stable across
 * snapshot reads — fine for Zustand's underlying useSyncExternalStore.
 */
export function useSyncErrorCount(): number {
  return useSyncHealthStore((s) => {
    let count = 0;
    for (const kind of Object.keys(s.entries) as SyncKind[]) {
      if (s.entries[kind].status === "error") count += 1;
    }
    return count;
  });
}

/**
 * Snapshot of all sync-health entries.
 *
 * IMPORTANT: the selector returns the `entries` record, NOT
 * `Object.values(...)`. Zustand v5 uses useSyncExternalStore internally,
 * which expects the selector to be reference-stable across calls when the
 * underlying state hasn't changed. Returning `Object.values(...)` from the
 * selector would mint a new array on every snapshot read and cause an
 * infinite render loop ("Maximum update depth exceeded"). The array is
 * derived outside the store call, where its identity doesn't matter.
 */
export function useSyncHealthEntries(): SyncHealthEntry[] {
  const entries = useSyncHealthStore((s) => s.entries);
  return Object.values(entries);
}

/** Human label for each kind, shown in the dropdown. */
export const SYNC_KIND_LABELS: Record<SyncKind, string> = {
  portal: "Customer portal",
  qb: "QuickBooks",
  vault: "Credential vault",
  automation: "Automation rules",
  startup: "App startup",
  backup: "Local backup",
  cloudBackup: "Cloud backup",
};
