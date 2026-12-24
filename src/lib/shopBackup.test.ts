import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { checkScheduledCloudBackup, getCloudConfig, saveCloudSettings, uploadCloudBackup } from "./cloudBackup";
import { useSyncHealthStore } from "./syncHealth";
import { execute } from "./database";

// Exercise the actual vault with a disposable key and in-memory settings.
const values: Record<string, string> = {};
vi.mock("./repositories", () => ({ settingsRepo: {
  get: async (key: string) => values[key] ?? null,
  getMultiple: async (keys: string[]) => Object.fromEntries(keys.filter(k => k in values).map(k => [k, values[k]])),
  set: async (key: string, value: string) => { values[key] = value; },
  setMultiple: async (entries: Record<string, string>) => { Object.assign(values, entries); },
} }));
vi.mock("./database", () => ({ execute: vi.fn(), getActiveConfig: () => ({ backend: "sqlite" }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const storage = new Map<string, Uint8Array>();
vi.mock("@tauri-apps/plugin-fs", () => ({
  BaseDirectory: { AppData: 1 },
  exists: async (path: string) => path === "vault/vault.key" || storage.has(path),
  readFile: async (path: string) => path === "vault/vault.key" ? new Uint8Array(32) : storage.get(path),
  writeFile: async (path: string, bytes: Uint8Array) => { storage.set(path, bytes); },
  remove: async (path: string) => { storage.delete(path); },
}));
vi.mock("@tauri-apps/api/path", () => ({ appConfigDir: async () => "/fictional", join: async (...p: string[]) => p.join("/") }));

const saved = {
  cloud_backup_auth: "keys", cloud_backup_access_key: "fixture-id", cloud_backup_secret_key: "fixture-secret",
  cloud_backup_bucket: "fictional-shop", cloud_backup_passphrase: "fictional-passphrase",
  cloud_backup_scope: "files", cloud_backup_schedule: "daily",
};
const webStorage = new Map<string, string>();
const uploaded = { success: true, object_key: "shop.recovery.enc", size_bytes: 389432,
  recovery: { included: 12, missing: [], external: [] } };

beforeEach(() => {
  for (const key of Object.keys(values)) delete values[key];
  storage.clear();
  webStorage.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => webStorage.get(key) ?? null,
    setItem: (key: string, value: string) => webStorage.set(key, value),
    removeItem: (key: string) => webStorage.delete(key),
  });
  vi.mocked(invoke).mockReset().mockResolvedValue({ ...uploaded });
  vi.mocked(execute).mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("routine shop file coverage", () => {
  it("runs the approved schedule despite a recent database-only backup, then waits", async () => {
    values.cloud_backup_last_time = new Date().toISOString();
    await saveCloudSettings(saved, true);
    await checkScheduledCloudBackup();
    expect(invoke).toHaveBeenCalledWith("cloud_backup_upload", expect.objectContaining({ recovery: true }));
    expect(values.cloud_backup_files_last_time).toBeTruthy();
    const approval = new TextDecoder().decode(storage.get("vault/file-backup.approval"));
    expect(approval).toMatch(/^enc:v1:/);
    expect(approval).not.toContain(saved.cloud_backup_passphrase);
    await checkScheduledCloudBackup();
    expect(invoke).toHaveBeenCalledOnce();
  });

  it("will not resume uploads from a ZIP containing SQLite and WebKit local storage", async () => {
    await saveCloudSettings(saved, true);
    storage.clear(); // ZIP restores neither the vault nor the local approval.
    await checkScheduledCloudBackup();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("shares a single paid upload across overlapping startup checks", async () => {
    await saveCloudSettings(saved, true);
    await Promise.all([checkScheduledCloudBackup(), checkScheduledCloudBackup()]);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it("does not count a finishing upload to the old bucket toward a newly confirmed plan", async () => {
    await saveCloudSettings(saved, true);
    vi.mocked(invoke).mockImplementationOnce(async () => {
      await saveCloudSettings({ ...saved, cloud_backup_bucket: "new-shop" }, true);
      return { ...uploaded };
    });
    await checkScheduledCloudBackup();
    expect(values.cloud_backup_files_last_time).toBeFalsy();
    await checkScheduledCloudBackup();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("refuses a scheduled upload if the shop has switched to manual only", async () => {
    await saveCloudSettings({ ...saved, cloud_backup_schedule: "manual", cloud_backup_scope: "database" });
    const result = await uploadCloudBackup({ scheduled: "daily", scope: "database" });
    expect(result.message).toMatch(/settings changed/i);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("never accepts a stored scope as consent on its own", async () => {
    await expect(saveCloudSettings(saved)).rejects.toThrow(/confirm/i);
    Object.assign(values, saved);
    await checkScheduledCloudBackup();
    expect(invoke).not.toHaveBeenCalled();
    expect(useSyncHealthStore.getState().entries.cloudBackup.status).toBe("error");
  });

  it("honors the confirmed choice for Backup Now and records incomplete coverage", async () => {
    await saveCloudSettings({ ...saved, cloud_backup_schedule: "manual" }, true);
    await checkScheduledCloudBackup();
    expect(invoke).not.toHaveBeenCalled();
    vi.mocked(invoke).mockResolvedValueOnce({ ...uploaded, recovery: { included: 11, missing: ["images/lost.jpg"], external: [] } });
    const result = await uploadCloudBackup();
    expect(invoke).toHaveBeenCalledWith("cloud_backup_upload", { config: await getCloudConfig(), dbPath: expect.any(String), recovery: true });
    expect(result.needsAttention).toBe(true);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("cloud_backup_log"), [uploaded.object_key, uploaded.size_bytes, "success", expect.stringContaining("1 missing")]);
    expect(JSON.stringify(vi.mocked(execute).mock.calls)).not.toContain("lost.jpg");
  });

  it.each([
    ["cloud_backup_bucket", "different"], ["cloud_backup_endpoint", "https://other.example.org"],
    ["cloud_backup_schedule", "weekly"], ["cloud_backup_passphrase", "changed"],
    ["cloud_backup_access_key", "other-id"], ["cloud_backup_secret_key", "changed"],
    ["cloud_backup_region", "different"], ["cloud_backup_scope", "unknown"],
  ])("pauses scheduled files when %s changes without approval", async (key, value) => {
    await saveCloudSettings(saved, true);
    values[key] = value;
    await checkScheduledCloudBackup();
    expect(invoke).not.toHaveBeenCalled();
    expect(values.cloud_backup_files_last_time).toBeFalsy();
    expect(useSyncHealthStore.getState().entries.cloudBackup.status).toBe("error");
  });

  it("does not fall back to a database copy or advance the clock on oversize", async () => {
    await saveCloudSettings(saved, true);
    vi.mocked(invoke).mockRejectedValueOnce("Recovery exceeds the 128 MiB or file inventory limit. Use Full Export (Zip) on protected storage.");
    await checkScheduledCloudBackup();
    expect(invoke).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledWith("cloud_backup_upload", expect.objectContaining({ recovery: true }));
    expect(values.cloud_backup_files_last_time).toBeFalsy();
    expect(values.cloud_backup_last_time).toBeUndefined();
    expect(useSyncHealthStore.getState().entries.cloudBackup.message).toContain("Full Export");
  });

  it("does not let a changed credential source or a restored schedule reuse an old approval", async () => {
    await saveCloudSettings({ ...saved, cloud_backup_auth: "aws-login", cloud_backup_aws_profile: "shop-day",
      cloud_backup_access_key: "", cloud_backup_secret_key: "", cloud_backup_schedule: "weekly" }, true);
    const approved = { ...values };
    values.cloud_backup_aws_profile = "different";
    await checkScheduledCloudBackup();
    expect(invoke).not.toHaveBeenCalled();
    await saveCloudSettings({ ...saved, cloud_backup_scope: "database" });
    Object.assign(values, approved);
    await checkScheduledCloudBackup();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("warns about missing files on a scheduled upload without exposing their paths", async () => {
    await saveCloudSettings({ ...saved, cloud_backup_schedule: "weekly" }, true);
    vi.mocked(invoke).mockResolvedValueOnce({ ...uploaded, recovery: { included: 10, missing: ["images/missing.png"], external: ["/source.exp"] } });
    await checkScheduledCloudBackup();
    const health = useSyncHealthStore.getState().entries.cloudBackup;
    expect(health.status).toBe("error");
    expect(health.message).toMatch(/1 missing.*1 external/);
    expect(health.message).not.toContain(".png");
    await checkScheduledCloudBackup();
    expect(invoke).toHaveBeenCalledOnce();
    values.cloud_backup_files_last_time = "2000-01-01T00:00:00Z";
    await checkScheduledCloudBackup();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(useSyncHealthStore.getState().entries.cloudBackup.status).toBe("ok");
  });
});
