import { create } from "zustand";

// Outlive Settings: navigation and background queries must not reopen SQLite
// while a native replacement may still be writing. Only a fresh app session
// clears an unknown result. A completed native refusal is safe to resume from.
export const useRestoreGuard = create<{ phase: "idle" | "applying" | "unknown" }>(() => ({ phase: "idle" }));

export const UNKNOWN_RESTORE = "The restore result was lost. The database may have changed. Do not retry. Fully exit and restart Aimbroidery, then check Customers and Orders. Keep your backups and any .pre-restore-cloud- folders.";

export function requireSettledRestore(): void {
  const { phase } = useRestoreGuard.getState();
  if (phase === "unknown") throw new Error(UNKNOWN_RESTORE);
  if (phase === "applying") throw new Error("A restore is already in progress.");
}
