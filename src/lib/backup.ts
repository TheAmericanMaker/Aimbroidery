import { copyFile, exists, mkdir, readDir, remove, BaseDirectory } from "@tauri-apps/plugin-fs";
import { save, open, ask } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { query, execute, closeDatabase, getActiveConfig, initDatabase } from "./database";

const BACKUP_DIR = "backups";
// Use shared constant to prevent filename drift (fixes D6.3)
import { DB_FILENAME } from "./databaseAdapter";
const DB_FILE = DB_FILENAME;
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
  const backupPath = `${BACKUP_DIR}/${backupName}`;

  // Copy database file
  await copyFile(DB_FILE, backupPath, {
    fromPathBaseDir: BaseDirectory.AppData,
    toPathBaseDir: BaseDirectory.AppData,
  });

  // Also copy WAL and SHM files if they exist (for consistency)
  try {
    const walExists = await exists(`${DB_FILE}-wal`, { baseDir: BaseDirectory.AppData });
    if (walExists) {
      await copyFile(`${DB_FILE}-wal`, `${backupPath}-wal`, {
        fromPathBaseDir: BaseDirectory.AppData,
        toPathBaseDir: BaseDirectory.AppData,
      });
    }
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

  // Build the absolute source path within AppData
  const base = await appDataDir();
  const sourcePath = await join(base, DB_FILE);

  // Use Rust command to copy outside the FS plugin sandbox
  await invoke("copy_file_to", { source: sourcePath, destination: savePath });

  return true;
}

/**
 * Export the ENTIRE AppData folder as a zip file.
 * Includes: database, images, designs, stitch files, settings.
 * Excludes: backups/ subdirectory.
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

/**
 * Restore from a full zip backup.
 * Extracts the zip to the AppData directory, overwriting existing files.
 * Shows a confirmation dialog before proceeding.
 */
export async function importFullBackup(): Promise<boolean> {
  const source = await open({
    title: "Restore from Backup",
    filters: [{ name: "Zip Archive", extensions: ["zip"] }],
    multiple: false,
  });

  if (!source) return false;

  // Confirm overwrite
  const confirmed = await ask(
    "This will overwrite ALL current data including the database, images, and designs. The app will need to restart after restoring. Are you sure?",
    { title: "Restore Backup", kind: "warning" }
  );

  if (!confirmed) return false;

  const sourcePath = Array.isArray(source) ? source[0] : source;
  if (!sourcePath) return false;

  const dbConfig = getActiveConfig();
  await closeDatabase();

  await applyFullBackupRestore(sourcePath, dbConfig);
  return true;
}

/**
 * Extract a full-backup zip (Rust side) then reopen the database.
 *
 * On restore failure the DB was closed and may be half-replaced, so we try to
 * reopen it. Crucially, a reopen failure is now surfaced (previously it was
 * swallowed by `.catch(() => {})`) so the caller learns the app may have no
 * working database connection and can prompt a restart, rather than silently
 * believing the DB is fine. Exported for testing.
 */
export async function applyFullBackupRestore(
  sourcePath: string,
  dbConfig: Parameters<typeof initDatabase>[0],
): Promise<void> {
  try {
    await invoke("import_full_backup", { source: sourcePath });
    await initDatabase(dbConfig);
  } catch (error) {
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
