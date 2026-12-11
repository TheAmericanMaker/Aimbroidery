import { query, execute, closeDatabase, initDatabase } from "./database";
import { settingsRepo } from "./repositories";
import { credentialVault } from "./credentialVault";
import { appDataDir, join } from "@tauri-apps/api/path";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CloudConfig {
  endpoint: string;
  region: string;
  bucket: string;
  access_key: string;
  secret_key: string;
  passphrase: string;
}

export interface CloudBackupResult {
  success: boolean;
  message: string;
  object_key: string | null;
  size_bytes: number | null;
}

export interface CloudBackupEntry {
  key: string;
  size_bytes: number;
  last_modified: string;
}

export interface CloudBackupLogEntry {
  id: number;
  object_key: string;
  size_bytes: number;
  status: string;
  error_message: string | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Cloud config helpers
// ---------------------------------------------------------------------------

const CLOUD_KEYS = [
  "cloud_backup_endpoint",
  "cloud_backup_region",
  "cloud_backup_bucket",
  "cloud_backup_access_key",
  "cloud_backup_secret_key",
  "cloud_backup_passphrase",
] as const;

/** Load cloud backup config from settings. Returns null if not configured. */
export async function getCloudConfig(): Promise<CloudConfig | null> {
  const vals = await credentialVault.getMultiple([...CLOUD_KEYS]);
  if (!vals.cloud_backup_bucket || !vals.cloud_backup_access_key || !vals.cloud_backup_passphrase) {
    return null;
  }
  return {
    endpoint: vals.cloud_backup_endpoint || "",
    region: vals.cloud_backup_region || "us-east-1",
    bucket: vals.cloud_backup_bucket,
    access_key: vals.cloud_backup_access_key,
    secret_key: vals.cloud_backup_secret_key || "",
    passphrase: vals.cloud_backup_passphrase,
  };
}

/** Check if cloud backup is fully configured. */
export async function isCloudConfigured(): Promise<boolean> {
  const config = await getCloudConfig();
  return config !== null;
}

/** Get the cloud backup schedule setting. */
export async function getCloudBackupSchedule(): Promise<string> {
  return (await settingsRepo.get("cloud_backup_schedule")) || "manual";
}

/** Get the last cloud backup timestamp. */
export async function getLastCloudBackupTime(): Promise<string | null> {
  return (await settingsRepo.get("cloud_backup_last_time")) || null;
}

// ---------------------------------------------------------------------------
// Core cloud backup operations
// ---------------------------------------------------------------------------

// Use shared constant to prevent filename drift (fixes D6.3)
import { DB_FILENAME } from "./databaseAdapter";
const DB_FILE = DB_FILENAME;

/** Upload an encrypted backup to cloud storage. */
export async function uploadCloudBackup(): Promise<CloudBackupResult> {
  const config = await getCloudConfig();
  if (!config) {
    return { success: false, message: "Cloud backup not configured", object_key: null, size_bytes: null };
  }

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const base = await appDataDir();
    const dbPath = await join(base, DB_FILE);

    const result = await invoke<CloudBackupResult>("cloud_backup_upload", {
      config,
      dbPath,
    });

    // Record in settings and log
    const now = new Date().toISOString();
    await settingsRepo.set("cloud_backup_last_time", now);
    await logCloudBackup(result);

    return result;
  } catch (err: any) {
    const result: CloudBackupResult = {
      success: false,
      message: err.message || "Cloud backup upload failed",
      object_key: null,
      size_bytes: null,
    };
    await logCloudBackup(result);
    return result;
  }
}

/** List cloud backups from the bucket. */
export async function listCloudBackups(): Promise<CloudBackupEntry[]> {
  const config = await getCloudConfig();
  if (!config) return [];

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<CloudBackupEntry[]>("cloud_backup_list", {
      request: {
        endpoint: config.endpoint,
        region: config.region,
        bucket: config.bucket,
        access_key: config.access_key,
        secret_key: config.secret_key,
        prefix: "bobbinboss/",
      },
    });
  } catch {
    return [];
  }
}

/**
 * Download and decrypt a backup from cloud storage, restoring to local DB.
 * Closes the active database connection before overwriting the file,
 * then reinitializes the connection. Caller should prompt a restart. (fixes D6.7, D3.1)
 */
export async function restoreCloudBackup(objectKey: string): Promise<CloudBackupResult> {
  const config = await getCloudConfig();
  if (!config) {
    return { success: false, message: "Cloud backup not configured", object_key: null, size_bytes: null };
  }

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const base = await appDataDir();
    const restorePath = await join(base, DB_FILE);

    // Close the active database connection BEFORE overwriting the file
    await closeDatabase();

    // Wrap the restore invoke with a timeout to prevent indefinite hangs
    // if the S3 endpoint is unreachable (fixes defect 3.3).
    const RESTORE_TIMEOUT_MS = 120_000; // 2 minutes
    const restorePromise = invoke<CloudBackupResult>("cloud_backup_restore", {
      request: {
        endpoint: config.endpoint,
        region: config.region,
        bucket: config.bucket,
        access_key: config.access_key,
        secret_key: config.secret_key,
        passphrase: config.passphrase,
        object_key: objectKey,
        restore_path: restorePath,
      },
    });
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Cloud restore timed out after 2 minutes. Check your network connection.")), RESTORE_TIMEOUT_MS)
    );
    const result = await Promise.race([restorePromise, timeoutPromise]);

    // Reinitialize the database with the restored file
    try {
      await initDatabase();
    } catch (reinitErr) {
      console.error("Failed to reinitialize database after restore:", reinitErr);
      // Append a restart hint to the result message
      return {
        ...result,
        message: (result.message || "") + " Please restart the application to complete the restore.",
      };
    }

    return {
      ...result,
      message: result.success
        ? "Backup restored successfully. Please restart the application for best results."
        : result.message,
    };
  } catch (err: any) {
    // Try to reinitialize the database even on failure
    try { await initDatabase(); } catch { /* best effort */ }
    return {
      success: false,
      message: err.message || "Cloud restore failed",
      object_key: objectKey,
      size_bytes: null,
    };
  }
}

/** Test cloud storage connection. */
export async function testCloudConnection(config: {
  endpoint: string;
  region: string;
  bucket: string;
  access_key: string;
  secret_key: string;
}): Promise<{ ok: boolean; message: string }> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const result = await invoke<CloudBackupResult>("cloud_backup_test_connection", config);
    return { ok: result.success, message: result.message };
  } catch (err: any) {
    return { ok: false, message: err.message || "Connection test failed" };
  }
}

// ---------------------------------------------------------------------------
// Scheduled cloud backup check (called on app startup)
// ---------------------------------------------------------------------------

/** Check if a scheduled cloud backup is due and run it if so. */
export async function checkScheduledCloudBackup(): Promise<void> {
  const schedule = await getCloudBackupSchedule();
  if (schedule === "manual") return;

  const configured = await isCloudConfigured();
  if (!configured) return;

  const lastTime = await getLastCloudBackupTime();
  if (!lastTime) {
    await uploadCloudBackup();
    return;
  }

  const lastDate = new Date(lastTime);
  const now = new Date();
  const diffDays = (now.getTime() - lastDate.getTime()) / (1000 * 60 * 60 * 24);

  if (schedule === "daily" && diffDays >= 1) {
    await uploadCloudBackup();
  } else if (schedule === "weekly" && diffDays >= 7) {
    await uploadCloudBackup();
  }
}

// ---------------------------------------------------------------------------
// Backup history logging
// ---------------------------------------------------------------------------

async function logCloudBackup(result: CloudBackupResult): Promise<void> {
  try {
    await execute(
      `INSERT INTO cloud_backup_log (object_key, size_bytes, status, error_message)
       VALUES ($1, $2, $3, $4)`,
      [
        result.object_key || "unknown",
        result.size_bytes || 0,
        result.success ? "success" : "failed",
        result.success ? null : result.message,
      ]
    );
  } catch (err) {
    // Don't break backup flow for logging failures — but do log to console (fixes D2.6)
    console.error("Failed to write cloud backup log entry:", err);
  }
}

/** Get cloud backup history, newest first. */
export async function getCloudBackupHistory(limit = 20): Promise<CloudBackupLogEntry[]> {
  return query<CloudBackupLogEntry>(
    "SELECT * FROM cloud_backup_log ORDER BY created_at DESC LIMIT $1",
    [limit]
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Format bytes into human-readable string. */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}
