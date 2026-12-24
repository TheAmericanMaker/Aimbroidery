import { BaseDirectory, exists, readFile, remove, writeFile } from "@tauri-apps/plugin-fs";
import { decryptLocal, encryptLocal, isEncrypted } from "./localEncryption";
import type { CloudConfig } from "./cloudBackup";

// The database (including a restored one) cannot by itself authorize future
// transfers of customer files. WebKit localStorage can ride along in full ZIPs;
// use the excluded vault instead. ZIP restore also discards this receipt.
const APPROVAL_PATH = "vault/file-backup.approval";
const LOCAL_APPROVAL = "aimbroidery.fileBackupApproval.v1";

async function fingerprint(config: CloudConfig, schedule: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([
    LOCAL_APPROVAL, schedule, config.endpoint, config.region, config.bucket,
    config.aws_profile, config.access_key, config.secret_key, config.passphrase,
  ]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

export async function forgetFileBackupApproval(): Promise<void> {
  const baseDir = BaseDirectory.AppData;
  if (await exists(APPROVAL_PATH, { baseDir })) await remove(APPROVAL_PATH, { baseDir });
}

export async function approveFileBackups(config: CloudConfig, schedule: string): Promise<void> {
  const approval = await encryptLocal(await fingerprint(config, schedule));
  await writeFile(APPROVAL_PATH, new TextEncoder().encode(approval), {
    baseDir: BaseDirectory.AppData, createNew: true, mode: 0o600,
  });
}

async function readApproval(): Promise<string> {
  return new TextDecoder().decode(await readFile(APPROVAL_PATH, { baseDir: BaseDirectory.AppData }));
}

export async function fileBackupsApproved(config: CloudConfig, schedule: string): Promise<boolean> {
  try {
    const approval = await readApproval();
    if (!approval || !isEncrypted(approval)) return false;
    const expected = await fingerprint(config, schedule);
    return await decryptLocal(approval) === expected && await readApproval() === approval;
  } catch {
    return false;
  }
}
