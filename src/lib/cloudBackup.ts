import { query, execute, closeDatabase, getActiveConfig, initDatabase } from "./database";
import { DB_FILENAME } from "./databaseAdapter";
import { describeRestoreReport, withExclusiveRestore, type FullRestoreReport } from "./backup";
import { settingsRepo } from "./repositories";
import { getShopCounts, type ShopCounts } from "./repositories/dashboardRepository";
import { requireSettledRestore, UNKNOWN_RESTORE, useRestoreGuard } from "./restoreGuard";
import { credentialVault } from "./credentialVault";
import { setTrustedWorkstationUserId } from "./auth";
import { approveFileBackups, fileBackupsApproved, forgetFileBackupApproval } from "./fileBackupConsent";
import { recordSyncError, recordSyncOk } from "./syncHealth";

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
  records?: ShopCounts;
  restartRequired?: boolean;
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
export async function saveCloudSettings(settings: Record<string, string>, confirmFiles = false): Promise<void> {
  const { cloud_backup_auth: auth, ...values } = settings;
  if (auth !== "keys" && auth !== "aws-login") throw new Error("Choose a credential source.");
  const scope = values.cloud_backup_scope ?? "database";
  const schedule = values.cloud_backup_schedule ?? "manual";
  const config = cloudConfigFromSettings(settings);
  if (scope !== "files" && scope !== "database") throw new Error("Choose what to back up.");
  if (scope === "files" && (!config || !confirmFiles || !["daily", "weekly", "manual"].includes(schedule))) {
    throw new Error("Confirm the file backup destination and schedule before saving.");
  }
  await settingsRepo.set("cloud_backup_auth", "pending");
  await forgetFileBackupApproval();
  if (scope === "files" && config) {
    await approveFileBackups(config, schedule);
    // A previous database copy, destination or plan doesn't protect these files.
    values.cloud_backup_files_last_time = "";
  }
  await credentialVault.setMultiple({ ...values, cloud_backup_scope: scope, cloud_backup_auth: auth });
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

type UploadChoice = { recovery: CloudConfig } | { routine: CloudConfig; scope: string } | { scheduled: string; scope: string };

/** A one-off recovery is independent of the saved routine backup policy. */
export async function uploadCloudBackup(choice?: UploadChoice): Promise<CloudBackupResult> {
  try {
    checkLocalShop();
  } catch (err) {
    return { success: false, message: String(err), object_key: null, size_bytes: null };
  }
  const vals = await credentialVault.getMultiple([...CLOUD_KEYS, "cloud_backup_scope", "cloud_backup_schedule"]);
  const config = cloudConfigFromSettings(vals);
  if (!config) {
    return { success: false, message: "Cloud backup not configured", object_key: null, size_bytes: null };
  }

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dbPath = await getDatabaseFilePath();

    const scope = vals.cloud_backup_scope ?? "database";
    const schedule = vals.cloud_backup_schedule ?? "manual";
    const oneOff = choice && "recovery" in choice;
    const approved = oneOff ? choice.recovery : choice && "routine" in choice ? choice.routine : null;
    if ((approved && (config.aws_profile !== approved.aws_profile ||
        (Object.keys(config) as (keyof CloudConfig)[]).some(key => config[key] !== approved[key]))) ||
        (choice && "scope" in choice && choice.scope !== scope) ||
        (choice && "scheduled" in choice && choice.scheduled !== schedule)) {
      throw new Error("Cloud settings changed. Reopen Settings and confirm the backup destination again.");
    }
    if (!oneOff && scope !== "database" && (scope !== "files" || !await fileBackupsApproved(config, schedule))) {
      throw new Error("Shop file backups paused. Confirm the destination and schedule again in Cloud Backup.");
    }
    const recovery = oneOff || scope === "files";
    checkLocalShop();
    requireSettledRestore();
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
    } else if (result.success) {
      result.message = "Database uploaded. Photos, artwork and stitch files were not included.";
    }
    // A scheduled upload can finish after the operator changes the file plan.
    if (result.success && !oneOff && (!recovery || await fileBackupsApproved(config, schedule))) {
      await settingsRepo.set(recovery ? "cloud_backup_files_last_time" : "cloud_backup_last_time", new Date().toISOString());
    }
    await logCloudBackup(result);

    return result;
  } catch (err: any) {
    const result: CloudBackupResult = {
      success: false,
      message: err instanceof Error ? err.message : String(err),
      object_key: null,
      size_bytes: null,
    };
    const includesFiles = (choice && "recovery" in choice) || vals.cloud_backup_scope === "files";
    await logCloudBackup(includesFiles ? { ...result, message: backupFailureAdvice(result.message) } : result);
    return result;
  }
}

/** List cloud backups from the bucket. */
export async function listCloudBackups(): Promise<CloudBackupEntry[]> {
  const config = await getCloudConfig();
  if (!config) return [];

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const entries = await invoke<CloudBackupEntry[]>("cloud_backup_list", {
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
    // Storage returns key order, usually oldest first, unlike our local history.
    const time = (entry: CloudBackupEntry) => {
      const value = Date.parse(entry.last_modified);
      return Number.isFinite(value) ? value : -Infinity;
    };
    return entries.sort((a, b) => time(b) - time(a) || b.key.localeCompare(a.key));
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
}

export function describeRecords({ customers, orders, designs }: ShopCounts): string {
  const label = (n: number, kind: string) => `${n} ${kind}${n === 1 ? "" : "s"}`;
  return [label(customers, "customer"), label(orders, "order"), label(designs, "design")].join(", ");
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
  reviewBackup?: (records: ShopCounts, coverage?: RecoveryCoverage) => Promise<boolean>,
): Promise<CloudBackupResult> {
  let restartRequired = false;
  try {
    return await withExclusiveRestore(async () => {
      checkLocalShop();
      const config = await getCloudConfig();
      if (!config) throw new Error("Cloud backup not configured");
      const { invoke, Resource } = await import("@tauri-apps/api/core");
      const { rid, records, recovery } = await invoke<{
        rid: number; records: ShopCounts; recovery?: RecoveryCoverage;
      }>("cloud_backup_restore", {
        request: { phase: "download", ...config, object_key: objectKey },
      });

      let applied: AppliedRestore | undefined;
      try {
        signal?.throwIfAborted();
        if (objectKey.endsWith(".recovery.enc") !== !!recovery) {
          throw new Error("Unexpected backup format. Nothing was changed.");
        }
        if (!records || ![records.customers, records.orders, records.designs].every(n => Number.isSafeInteger(n) && n >= 0)) {
          throw new Error("Could not preview the backup. Nothing was changed.");
        }
        if (!(await reviewBackup?.(records, recovery))) {
          throw new Error("Restore cancelled. Nothing was changed.");
        }
        checkLocalShop();
        signal?.throwIfAborted();
        const dbConfig = getActiveConfig();
        // A numeric user id can belong to a different person in the incoming shop.
        if (recovery) setTrustedWorkstationUserId(null);
        await forgetFileBackupApproval();
        await closeDatabase();
        let failure: string | undefined;
        try {
          signal?.throwIfAborted();
          checkLocalShop();
          // A rejected IPC call cannot distinguish a failed dispatch from a
          // successful commit whose response was lost. Do not reopen on either.
          restartRequired = true;
          useRestoreGuard.setState({ phase: "applying" });
          const response = await invoke<AppliedRestore | { refused: string }>("cloud_backup_restore", {
            request: { phase: "apply", rid },
          });
          if ("refused" in response && typeof response.refused === "string" && !("report" in response)) {
            failure = response.refused;
            restartRequired = false;
          } else if ("report" in response && response.report?.databaseRestored === true && response.previous_database) {
            applied = response;
          } else {
            throw new Error(UNKNOWN_RESTORE);
          }
          useRestoreGuard.setState({ phase: "idle" });
        } catch (err) {
          if (restartRequired) {
            useRestoreGuard.setState({ phase: "unknown" });
            throw new Error(UNKNOWN_RESTORE);
          }
          failure = String(err);
        }

        try {
          await initDatabase(dbConfig);
        } catch (err) {
          restartRequired = true;
          const state = applied
            ? `The database was replaced. Previous database: ${applied.previous_database}.`
            : `Restore failed (${failure}).`;
          throw new Error(`${state} The database could not be reopened (${err}). Please restart the app.`);
        }
        if (!applied) throw new Error(failure || "No restore report was returned. Check the database before retrying.");
        // Check the connection the UI actually uses, not another read of the staged file.
        const reopened = await getShopCounts().catch(() => null);
        if (!reopened || reopened.customers !== records.customers ||
            reopened.orders !== records.orders || reopened.designs !== records.designs) {
          const problem = reopened
            ? `Record counts do not match. Backup: ${describeRecords(records)}. Reopened shop: ${describeRecords(reopened)}.`
            : "Could not verify the reopened shop.";
          throw new Error(`${problem} The database may have changed. Stop and restart before continuing. Previous database: ${applied.previous_database}`);
        }
        const { message, needsAttention } = describeRestoreReport(applied.report);
        const scope = recovery
          ? `${describeCoverage(recovery)} Re-enter service credentials (including SMTP and cloud backup) in Settings. Portal links and sessions were reset.`
          : "Artwork and stitch files were not restored.";
        return {
          success: true, needsAttention: needsAttention || !!recovery, recovery, records, restartRequired,
          object_key: objectKey, size_bytes: applied.size_bytes,
          message: `${message} Reopened shop: ${describeRecords(records)} (excluding Trash). ${scope} Restart the app before continuing. Previous database: ${applied.previous_database}`,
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
      object_key: objectKey, restartRequired,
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

// Strict Mode can start two boot effects before either upload has completed.
let scheduleCheck: Promise<void> | undefined;
export function checkScheduledCloudBackup(): Promise<void> {
  scheduleCheck ??= runScheduledBackup().finally(() => { scheduleCheck = undefined; });
  return scheduleCheck;
}

async function runScheduledBackup(): Promise<void> {
  if (getActiveConfig().backend !== "sqlite") return;
  const schedule = await getCloudBackupSchedule();
  if (schedule !== "daily" && schedule !== "weekly") return;
  // Startup initializes SQLite before a saved LAN preference can be applied.
  if (await settingsRepo.get("db_backend") === "postgres") return;

  const scope = (await settingsRepo.get("cloud_backup_scope")) ?? "database";
  const lastTime = scope === "files" ? await settingsRepo.get("cloud_backup_files_last_time") : await getLastCloudBackupTime();
  const interval = (schedule === "weekly" ? 7 : 1) * 86_400_000;
  if (lastTime && Date.now() - Date.parse(lastTime) < interval) return;
  const result = await uploadCloudBackup({ scheduled: schedule, scope });
  if (!result.success) recordSyncError("cloudBackup", backupFailureAdvice(result.message));
  else if (result.needsAttention) recordSyncError("cloudBackup", result.message);
  else recordSyncOk("cloudBackup");
}

// Never echo raw provider errors or private file paths into the sync badge.
export function backupFailureAdvice(message: string | null): string {
  if (message?.includes("128 MiB") || message?.includes("backup too large")) return "Shop backup too large. Use Full Export (Zip) on protected storage.";
  if (message?.includes("backups paused")) return "File backups paused. Confirm the destination and schedule in Cloud Backup.";
  return "Backup failed. Check your storage settings, sign-in and managed files.";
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
    "SELECT * FROM cloud_backup_log ORDER BY created_at DESC, id DESC LIMIT $1",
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
