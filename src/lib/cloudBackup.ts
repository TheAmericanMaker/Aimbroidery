import { query, execute, closeDatabase, getActiveConfig, initDatabase } from "./database";
import { DB_FILENAME } from "./databaseAdapter";
import { describeRestoreReport, withExclusiveRestore, type FullRestoreReport } from "./backup";
import { settingsRepo } from "./repositories";
import { credentialVault } from "./credentialVault";
import { setTrustedWorkstationUserId } from "./auth";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CloudConfig {
  endpoint: string;
  region: string;
  bucket: string;
  access_key: string;
  secret_key: string;
  aws_profile?: string;
  passphrase: string;
}

export interface RecoveryCoverage {
  included: number;
  missing: string[];
  external: string[];
}

export function describeCoverage({ included, missing, external }: RecoveryCoverage): string {
  return `${included} managed files included, ${missing.length} missing, ${external.length} external (not copied).`;
}

export interface CloudBackupResult {
  recovery?: RecoveryCoverage;
  success: boolean;
  needsAttention?: boolean;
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

export const CLOUD_KEYS = [
  "cloud_backup_auth",
  "cloud_backup_aws_profile",
  "cloud_backup_endpoint",
  "cloud_backup_region",
  "cloud_backup_bucket",
  "cloud_backup_access_key",
  "cloud_backup_secret_key",
  "cloud_backup_passphrase",
] as const;

export function validAwsProfile(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(name) && name.toLowerCase() !== "default";
}

/** Build the same destination for form consent, scheduled uploads and downloads. */
export function cloudConfigFromSettings(vals: Record<string, string>): CloudConfig | null {
  if (!vals.cloud_backup_bucket?.trim() || !vals.cloud_backup_passphrase?.trim()) return null;
  const auth = vals.cloud_backup_auth || "keys"; // Older installs have no mode setting.
  const profile = vals.cloud_backup_aws_profile || "";
  if (auth === "aws-login") {
    if (!validAwsProfile(profile) || vals.cloud_backup_endpoint || vals.cloud_backup_access_key || vals.cloud_backup_secret_key) return null;
  } else if (auth !== "keys" || profile || !vals.cloud_backup_access_key?.trim()) {
    return null;
  }
  return {
    endpoint: vals.cloud_backup_endpoint || "",
    region: vals.cloud_backup_region || "us-east-1",
    bucket: vals.cloud_backup_bucket,
    ...(profile ? { aws_profile: profile } : {}),
    access_key: vals.cloud_backup_access_key || "",
    secret_key: vals.cloud_backup_secret_key || "",
    passphrase: vals.cloud_backup_passphrase,
  };
}

/** Settings are written one by one. Never use a half-saved combination of
 * profile, bucket, key and passphrase, including on the next startup. */
export async function saveCloudSettings(settings: Record<string, string>): Promise<void> {
  const { cloud_backup_auth: auth, ...values } = settings;
  if (auth !== "keys" && auth !== "aws-login") throw new Error("Choose a credential source.");
  await settingsRepo.set("cloud_backup_auth", "pending");
  await credentialVault.setMultiple({ ...values, cloud_backup_auth: auth });
}

/** An unavailable workstation profile must not select a different credential source. */
export async function getCloudConfig(): Promise<CloudConfig | null> {
  return cloudConfigFromSettings(await credentialVault.getMultiple([...CLOUD_KEYS]));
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
// The database lives in the app config dir, which on Linux is not AppData.
import { getDatabaseFilePath } from "./dbFile";

function checkLocalShop() {
  const { backend, sqlitePath } = getActiveConfig();
  if (backend !== "sqlite" || (sqlitePath != null && sqlitePath !== `sqlite:${DB_FILENAME}`)) {
    throw new Error("Cloud backup and restore require the default local SQLite shop, not PostgreSQL or a custom database.");
  }
}

/** Upload an encrypted backup to cloud storage. */
export async function uploadCloudBackup(choice: "database" | { recovery: CloudConfig } = "database"): Promise<CloudBackupResult> {
  try {
    checkLocalShop();
  } catch (err) {
    return { success: false, message: String(err), object_key: null, size_bytes: null };
  }
  const config = await getCloudConfig();
  if (!config) {
    return { success: false, message: "Cloud backup not configured", object_key: null, size_bytes: null };
  }

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dbPath = await getDatabaseFilePath();

    checkLocalShop();
    const recovery = choice !== "database";
    if (recovery && (config.aws_profile !== choice.recovery.aws_profile ||
        (Object.keys(config) as (keyof CloudConfig)[]).some(key => config[key] !== choice.recovery[key]))) {
      throw new Error("Cloud settings changed. Reopen Settings and confirm the recovery destination again.");
    }
    const result = await invoke<CloudBackupResult>("cloud_backup_upload", {
      config,
      dbPath,
      ...(recovery ? { recovery: true } : {}),
    });

    if (result.success && recovery) {
      if (!result.recovery) throw new Error("Could not confirm recovery file coverage. Check the uploaded object.");
      const { missing, external } = result.recovery;
      result.needsAttention = missing.length > 0 || external.length > 0;
      result.message = `Recovery uploaded. ${describeCoverage(result.recovery)}`;
    }
    // A one-off recovery upload must not postpone the regular database backup.
    if (result.success && !recovery) await settingsRepo.set("cloud_backup_last_time", new Date().toISOString());
    await logCloudBackup(result);

    return result;
  } catch (err: any) {
    const result: CloudBackupResult = {
      success: false,
      message: err instanceof Error ? err.message : String(err),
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
        ...(config.aws_profile ? { aws_profile: config.aws_profile } : {}),
        prefix: "bobbinboss/",
      },
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
}

interface AppliedRestore {
  report: FullRestoreReport;
  previous_database: string;
  size_bytes: number;
}

/** Rust times out the download only. Once apply starts we must await its final outcome. */
export async function restoreCloudBackup(
  objectKey: string,
  signal?: AbortSignal,
  reviewRecovery?: (coverage: RecoveryCoverage) => Promise<boolean>,
): Promise<CloudBackupResult> {
  try {
    return await withExclusiveRestore(async () => {
      checkLocalShop();
      const config = await getCloudConfig();
      if (!config) throw new Error("Cloud backup not configured");
      const { invoke, Resource } = await import("@tauri-apps/api/core");
      const { rid, recovery } = await invoke<{ rid: number; recovery?: RecoveryCoverage }>("cloud_backup_restore", {
        request: { phase: "download", ...config, object_key: objectKey },
      });

      let applied: AppliedRestore | undefined;
      try {
        signal?.throwIfAborted();
        if (objectKey.endsWith(".recovery.enc") !== !!recovery) {
          throw new Error("Unexpected backup format. Nothing was changed.");
        }
        if (recovery && !(await reviewRecovery?.(recovery))) {
          throw new Error("Recovery cancelled. Nothing was changed.");
        }
        checkLocalShop();
        signal?.throwIfAborted();
        const dbConfig = getActiveConfig();
        // A numeric user id can belong to a different person in the incoming shop.
        if (recovery) setTrustedWorkstationUserId(null);
        await closeDatabase();
        let failure: string | undefined;
        try {
          signal?.throwIfAborted();
          checkLocalShop();
          applied = await invoke<AppliedRestore>("cloud_backup_restore", {
            request: { phase: "apply", rid },
          });
        } catch (err) {
          failure = String(err);
        }

        try {
          await initDatabase(dbConfig);
        } catch (err) {
          const state = applied
            ? `The database was replaced. Previous database: ${applied.previous_database}.`
            : `Restore failed (${failure}).`;
          throw new Error(`${state} The database could not be reopened (${err}). Please restart the app.`);
        }
        if (!applied) throw new Error(failure || "No restore report was returned. Check the database before retrying.");
        const { message, needsAttention } = describeRestoreReport(applied.report);
        const scope = recovery
          ? `${describeCoverage(recovery)} Re-enter service credentials (including SMTP and cloud backup) in Settings. Portal links and sessions were reset.`
          : "Artwork and stitch files were not restored.";
        return {
          success: true, needsAttention: needsAttention || !!recovery, recovery,
          object_key: objectKey, size_bytes: applied.size_bytes,
          message: `${message} ${scope} Restart the app before continuing. Previous database: ${applied.previous_database}`,
        };
      } finally {
        // IPC can fail before Rust takes the download. If Rust already took
        // it, close rejects; never hide the underlying restore/reopen error.
        if (!applied) await new Resource(rid).close().catch(() => {});
      }
    });
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      object_key: objectKey,
      size_bytes: null,
    };
  }
}

/** Test cloud storage connection. */
export async function testCloudConnection(config: Omit<CloudConfig, "passphrase">): Promise<{ ok: boolean; message: string }> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const result = await invoke<CloudBackupResult>("cloud_backup_test_connection", {
      endpoint: config.endpoint, region: config.region, bucket: config.bucket,
      accessKey: config.access_key, secretKey: config.secret_key,
      ...(config.aws_profile !== undefined ? { awsProfile: config.aws_profile } : {}),
    });
    return { ok: result.success, message: result.message };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

// ---------------------------------------------------------------------------
// Scheduled cloud backup check (called on app startup)
// ---------------------------------------------------------------------------

/** Check if a scheduled cloud backup is due and run it if so. */
export async function checkScheduledCloudBackup(): Promise<void> {
  if (getActiveConfig().backend !== "sqlite") return;
  const schedule = await getCloudBackupSchedule();
  if (schedule === "manual") return;
  // Startup initializes SQLite before a saved LAN preference can be applied.
  if (await settingsRepo.get("db_backend") === "postgres") return;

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
        // Keep the omission counts visible in history without logging paths.
        result.success && !result.needsAttention ? null : result.message,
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
