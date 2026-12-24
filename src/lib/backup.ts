import { exists, mkdir, readDir, remove, BaseDirectory } from "@tauri-apps/plugin-fs";
import { save, open, ask } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { query, execute, closeDatabase, getActiveConfig, initDatabase } from "./database";

import { getDatabaseFilePath } from "./dbFile";
import { requireSettledRestore } from "./restoreGuard";
import { forgetFileBackupApproval } from "./fileBackupConsent";
import { clearKeyCache } from "./localEncryption";
import { PROVIDERS } from "./ai/providerCatalog";

const BACKUP_DIR = "backups";
const MAX_BACKUPS = 10; // Keep the latest N backups, prune older ones

/**
 * Create a timestamped backup of the database within AppData/backups/.
 * Returns the backup filename on success.
 */
export async function createBackup(): Promise<string> {
  // Ensure backup directory exists
  const dirExists = await exists(BACKUP_DIR, { baseDir: BaseDirectory.AppData });
  if (!dirExists) {
    await mkdir(BACKUP_DIR, { baseDir: BaseDirectory.AppData, recursive: true });
  }

  // Generate timestamped filename
  const now = new Date();
  const timestamp = now.toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  const backupName = `backup_${timestamp}.db`;

  // Copy the database file. It lives in the app config dir (see dbFile.ts),
  // which on Linux is not AppData, so copy by absolute path.
  const dbPath = await getDatabaseFilePath();
  const backupAbs = await join(await appDataDir(), BACKUP_DIR, backupName);
  await invoke("copy_file_to", { source: dbPath, destination: backupAbs });

  // Also copy the WAL file if it exists (for consistency)
  try {
    await invoke("copy_file_to", { source: `${dbPath}-wal`, destination: `${backupAbs}-wal` });
  } catch {
    // WAL might not exist, that's fine
  }

  // Record backup time in settings
  await execute(
    "INSERT INTO settings (key, value) VALUES ('last_backup_time', $1) ON CONFLICT(key) DO UPDATE SET value = $1",
    [now.toISOString()]
  );

  // Prune old backups
  await pruneBackups();

  return backupName;
}

/**
 * Export the database to a user-chosen location via save dialog.
 * Uses a Rust command to copy the file outside the AppData sandbox.
 */
export async function exportBackup(): Promise<boolean> {
  const now = new Date();
  const timestamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const defaultName = `aimbroidery_backup_${timestamp}.db`;

  const savePath = await save({
    defaultPath: defaultName,
    filters: [{ name: "SQLite Database", extensions: ["db"] }],
  });

  if (!savePath) return false;

  // The database lives in the app config dir (not AppData on Linux).
  const sourcePath = await getDatabaseFilePath();

  // Use Rust command to copy outside the FS plugin sandbox
  await invoke("copy_file_to", { source: sourcePath, destination: savePath });

  return true;
}

/**
 * Export a SQLite snapshot plus available app files, not external links.
 * Excludes: backups/ subdirectory and the credential vault key
 * (GHSA-72fj-j5w2-7m8m), so saved passwords and API keys in the backup can
 * only be read on this computer.
 */
export async function exportFullBackup(): Promise<boolean> {
  const now = new Date();
  const timestamp = now.toISOString().slice(0, 10);
  const defaultName = `aimbroidery-full-backup-${timestamp}.zip`;

  const savePath = await save({
    title: "Export Full Backup",
    defaultPath: defaultName,
    filters: [{ name: "Zip Archive", extensions: ["zip"] }],
  });

  if (!savePath) return false;

  await invoke("export_full_backup", { destination: savePath });
  return true;
}

/** Shown after a successful full export. */
export const FULL_BACKUP_EXPORTED_MESSAGE =
  "Local ZIP exported. Protect it off this computer and check the files you need. " +
  "External links and PostgreSQL data are not copied. The key for saved passwords and API keys " +
  "is not included; re-enter them in Settings on a different computer.";

/** Mirrors `RestoreReport` in `src-tauri/src/backup_security.rs`. */
export interface FullRestoreReport {
  /** The backup contained a database and it replaced the current one. */
  databaseRestored: boolean;
  vaultKey: "kept_local" | "restored_from_backup" | "ignored_backup_key" | "none";
  /** False when the backup had no database or its settings couldn't be read. */
  credentialsChecked: boolean;
  /** Settings keys whose saved value this computer can't decrypt. */
  credentialsNeedingReentry: string[];
  warnings: string[];
}

const CREDENTIAL_LABELS: Record<string, string> = {
  db_pg_password: "PostgreSQL password",
  smtp_password: "email (SMTP) password",
  imap_password: "email inbox (IMAP) password",
  cloud_backup_access_key: "cloud backup access key",
  cloud_backup_secret_key: "cloud backup secret key",
  cloud_backup_passphrase: "cloud backup passphrase",
  cloud_backup_aws_profile: "AWS login profile name",
  web_search_api_key: "web search API key",
};

function credentialLabel(key: string): string {
  if (CREDENTIAL_LABELS[key]) return CREDENTIAL_LABELS[key];
  const provider = PROVIDERS.find((p) => p.settings.apiKey === key);
  return provider ? `${provider.label} API key` : key;
}

/** User-facing summary of a full-backup restore. */
export function describeRestoreReport(report: FullRestoreReport): {
  message: string;
  needsAttention: boolean;
} {
  const parts: string[] = [];
  let needsAttention = false;

  parts.push(
    report.databaseRestored
      ? "Backup restored."
      : "Backup restored. It did not include a database, so your current database was kept.",
  );

  if (report.vaultKey === "ignored_backup_key") {
    parts.push("The saved passwords on this computer were kept.");
  } else if (report.vaultKey === "restored_from_backup") {
    parts.push("This older backup's key for saved passwords was restored with it.");
  }

  if (report.credentialsNeedingReentry.length > 0) {
    needsAttention = true;
    const names = report.credentialsNeedingReentry.map(credentialLabel).join(", ");
    parts.push(
      `These saved credentials came from another computer and can't be unlocked here. ` +
        `Please re-enter them in Settings: ${names}.`,
    );
  } else if (report.databaseRestored && !report.credentialsChecked) {
    needsAttention = true;
    parts.push(
      "Could not check the saved passwords and API keys. If email, cloud backup or the AI " +
        "assistant stop working, re-enter their credentials in Settings.",
    );
  }

  if (report.warnings.length > 0) {
    needsAttention = true;
    parts.push(`Warnings: ${report.warnings.join("; ")}`);
  }

  return { message: parts.join(" "), needsAttention };
}

// The two Settings sections can be open together. Never queue a second
// replacement behind the one the operator is currently waiting for.
let restoring = false;
export async function withExclusiveRestore<T>(restore: () => Promise<T>): Promise<T> {
  requireSettledRestore();
  if (restoring) throw new Error("A restore is already in progress.");
  restoring = true;
  try {
    return await restore();
  } finally {
    restoring = false;
  }
}

/**
 * Restore from a full zip backup.
 * Extracts the zip to the AppData directory (the database goes to its own
 * directory; see dbFile.ts), overwriting existing files. This computer's
 * credential key is kept unless an older backup brings its own key along
 * with its database. Shows a confirmation dialog before proceeding.
 * Returns the restore report, or null if the user cancelled.
 */
export async function importFullBackup(): Promise<FullRestoreReport | null> {
  const source = await open({
    title: "Restore from Backup",
    filters: [{ name: "Zip Archive", extensions: ["zip"] }],
    multiple: false,
  });

  if (!source) return null;

  // Confirm overwrite
  const confirmed = await ask(
    "Replace the local SQLite database and matching app files included in this ZIP? External files and PostgreSQL are not restored. Restart the app afterward.",
    { title: "Restore Backup", kind: "warning" }
  );

  if (!confirmed) return null;

  const sourcePath = Array.isArray(source) ? source[0] : source;
  if (!sourcePath) return null;

  return withExclusiveRestore(async () => {
    const dbConfig = getActiveConfig();
    await forgetFileBackupApproval();
    await closeDatabase();
    return applyFullBackupRestore(sourcePath, dbConfig);
  });
}

/**
 * Extract a full-backup zip (Rust side) then reopen the database.
 *
 * On restore failure the DB was closed and may be half-replaced, so we try to
 * reopen it. Crucially, a reopen failure is now surfaced (previously it was
 * swallowed by `.catch(() => {})`) so the caller learns the app may have no
 * working database connection and can prompt a restart, rather than silently
 * believing the DB is fine. Exported for testing.
 *
 * The cached credential key is dropped either way: a restore can put an
 * older backup's key in place, and a rollback puts the previous one back.
 */
export async function applyFullBackupRestore(
  sourcePath: string,
  dbConfig: Parameters<typeof initDatabase>[0],
): Promise<FullRestoreReport> {
  try {
    const report = await invoke<FullRestoreReport>("import_full_backup", { source: sourcePath });
    clearKeyCache();
    await initDatabase(dbConfig);
    return report;
  } catch (error) {
    clearKeyCache();
    try {
      await initDatabase(dbConfig);
    } catch (reinitError) {
      const restoreMsg = error instanceof Error ? error.message : String(error);
      const reinitMsg = reinitError instanceof Error ? reinitError.message : String(reinitError);
      throw new Error(
        `Restore failed (${restoreMsg}) and the database could not be reopened afterward ` +
          `(${reinitMsg}). The app may have no working database connection — please restart the app.`,
      );
    }
    // DB reopened successfully; surface the original restore failure to the caller.
    throw error;
  }
}

/**
 * Open the app data folder in the system file explorer.
 */
export async function openAppDataFolder(): Promise<void> {
  const base = await appDataDir();
  await revealItemInDir(base);
}

/**
 * Keep only the latest MAX_BACKUPS files, remove older ones.
 */
async function pruneBackups(): Promise<void> {
  try {
    const entries = await readDir(BACKUP_DIR, { baseDir: BaseDirectory.AppData });
    const backupFiles = entries
      .filter((e) => e.name?.startsWith("backup_") && e.name?.endsWith(".db") && !e.name?.includes("-wal") && !e.name?.includes("-shm"))
      .sort((a, b) => (b.name || "").localeCompare(a.name || "")); // newest first

    if (backupFiles.length > MAX_BACKUPS) {
      const toRemove = backupFiles.slice(MAX_BACKUPS);
      for (const file of toRemove) {
        await remove(`${BACKUP_DIR}/${file.name}`, { baseDir: BaseDirectory.AppData });
        // Also remove WAL/SHM companions
        try {
          await remove(`${BACKUP_DIR}/${file.name}-wal`, { baseDir: BaseDirectory.AppData });
        } catch { /* ignore */ }
        try {
          await remove(`${BACKUP_DIR}/${file.name}-shm`, { baseDir: BaseDirectory.AppData });
        } catch { /* ignore */ }
      }
    }
  } catch {
    // Directory might not exist yet
  }
}

/**
 * Get the last backup time from settings.
 */
export async function getLastBackupTime(): Promise<string | null> {
  const rows = await query<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'last_backup_time'"
  );
  return rows[0]?.value || null;
}

/**
 * Get auto-backup interval setting.
 * Returns 'daily', 'weekly', or 'manual'.
 */
export async function getBackupInterval(): Promise<string> {
  const rows = await query<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'backup_interval'"
  );
  return rows[0]?.value || "manual";
}

/**
 * Check if an auto-backup is due based on interval setting.
 * Call this on app startup.
 */
export async function checkAutoBackup(): Promise<void> {
  const interval = await getBackupInterval();
  if (interval === "manual") return;

  const lastBackup = await getLastBackupTime();
  if (!lastBackup) {
    // Never backed up — do it now
    await createBackup();
    return;
  }

  const lastDate = new Date(lastBackup);
  const now = new Date();
  const diffMs = now.getTime() - lastDate.getTime();
  const diffDays = diffMs / (1000 * 60 * 60 * 24);

  if (interval === "daily" && diffDays >= 1) {
    await createBackup();
  } else if (interval === "weekly" && diffDays >= 7) {
    await createBackup();
  }
}
