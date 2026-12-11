import { settingsRepo, trashRepo } from "./repositories";

/**
 * Run on app startup: purge trash items older than the configured auto-purge threshold.
 * If auto-purge is disabled (0 days), does nothing.
 */
export async function checkAutoTrashPurge(): Promise<void> {
  try {
    const daysSetting = await settingsRepo.get("trash_auto_purge_days");
    const days = parseInt(daysSetting || "30") || 0;
    if (days > 0) {
      await trashRepo.purgeOlderThan(days);
    }
  } catch {
    // Non-critical — don't block app startup
  }
}
