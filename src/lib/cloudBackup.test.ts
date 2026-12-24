/**
 * Tests for the cloud backup module.
 *
 * Covers: config detection, schedule logic, history queries, formatBytes utility.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock dependencies
vi.mock("./auth", () => ({ setTrustedWorkstationUserId: vi.fn() }));
vi.mock("./database", () => ({
  query: vi.fn(),
  execute: vi.fn(),
  closeDatabase: vi.fn(),
  getActiveConfig: vi.fn(() => ({ backend: "sqlite" })),
  initDatabase: vi.fn(),
}));

vi.mock("./repositories", () => ({
  settingsRepo: {
    getMultiple: vi.fn(),
    get: vi.fn(),
    set: vi.fn(),
  },
}));

vi.mock("@tauri-apps/api/path", () => ({
  appDataDir: vi.fn().mockResolvedValue("/mock/appdata"),
  appConfigDir: vi.fn().mockResolvedValue("/mock/appconfig"),
  join: vi.fn((...parts: string[]) => Promise.resolve(parts.join("/"))),
}));

const discard = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@tauri-apps/plugin-fs", () => ({ BaseDirectory: { AppData: 1 }, exists: async () => false }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Resource: class { close = discard; },
}));

import {
  getCloudConfig,
  isCloudConfigured,
  getCloudBackupSchedule,
  getLastCloudBackupTime,
  getCloudBackupHistory,
  formatBytes,
  checkScheduledCloudBackup,
  saveCloudSettings,
  testCloudConnection,
  listCloudBackups,
  uploadCloudBackup,
  restoreCloudBackup,
} from "./cloudBackup";
import { settingsRepo } from "./repositories";
import { credentialVault } from "./credentialVault";
import { setTrustedWorkstationUserId } from "./auth";
import { closeDatabase, execute, getActiveConfig, initDatabase, query } from "./database";
import { invoke } from "@tauri-apps/api/core";
import { useRestoreGuard } from "./restoreGuard";

const mockSettingsRepo = vi.mocked(settingsRepo);
const mockQuery = vi.mocked(query);
const mockInvoke = vi.mocked(invoke);

beforeEach(() => {
  useRestoreGuard.setState({ phase: "idle" });
  vi.clearAllMocks();
});

// ── Cloud Config ────────────────────────────────────────────────────────────

describe("getCloudConfig", () => {
  it("returns null when bucket is empty", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "",
      cloud_backup_access_key: "key",
      cloud_backup_passphrase: "pass",
    });
    expect(await getCloudConfig()).toBeNull();
  });

  it("returns null when access_key is empty", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "mybucket",
      cloud_backup_access_key: "",
      cloud_backup_passphrase: "pass",
    });
    expect(await getCloudConfig()).toBeNull();
  });

  it("returns null when passphrase is empty", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "mybucket",
      cloud_backup_access_key: "key",
      cloud_backup_passphrase: "",
    });
    expect(await getCloudConfig()).toBeNull();
  });

  it("returns config when all required fields are present", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_endpoint: "https://s3.example.com",
      cloud_backup_region: "eu-west-1",
      cloud_backup_bucket: "mybucket",
      cloud_backup_access_key: "AKIA123",
      cloud_backup_secret_key: "secret",
      cloud_backup_passphrase: "mypassphrase",
    });

    const config = await getCloudConfig();
    expect(config).toEqual({
      endpoint: "https://s3.example.com",
      region: "eu-west-1",
      bucket: "mybucket",
      access_key: "AKIA123",
      secret_key: "secret",
      passphrase: "mypassphrase",
    });
  });

  it("uses defaults for missing optional fields", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "mybucket",
      cloud_backup_access_key: "key",
      cloud_backup_passphrase: "pass",
    });

    const config = await getCloudConfig();
    expect(config).not.toBeNull();
    expect(config!.endpoint).toBe("");
    expect(config!.region).toBe("us-east-1");
    expect(config!.secret_key).toBe("");
  });
});

describe("isCloudConfigured", () => {
  it("returns false when not configured", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({});
    expect(await isCloudConfigured()).toBe(false);
  });

  it("returns true when configured", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "b",
      cloud_backup_access_key: "k",
      cloud_backup_passphrase: "p",
    });
    expect(await isCloudConfigured()).toBe(true);
  });
});

// ── Schedule ────────────────────────────────────────────────────────────────

describe("getCloudBackupSchedule", () => {
  it("returns manual by default", async () => {
    mockSettingsRepo.get.mockResolvedValue(null);
    expect(await getCloudBackupSchedule()).toBe("manual");
  });

  it("returns stored value", async () => {
    mockSettingsRepo.get.mockResolvedValue("daily");
    expect(await getCloudBackupSchedule()).toBe("daily");
  });
});

describe("getLastCloudBackupTime", () => {
  it("returns null when no backup has been made", async () => {
    mockSettingsRepo.get.mockResolvedValue(null);
    expect(await getLastCloudBackupTime()).toBeNull();
  });

  it("returns stored timestamp", async () => {
    mockSettingsRepo.get.mockResolvedValue("2025-01-15T10:00:00Z");
    expect(await getLastCloudBackupTime()).toBe("2025-01-15T10:00:00Z");
  });
});

// ── checkScheduledCloudBackup ───────────────────────────────────────────────

describe("checkScheduledCloudBackup", () => {
  it("does not schedule local uploads during startup with a saved LAN preference", async () => {
    mockSettingsRepo.get.mockImplementation(async key => {
      if (key === "db_backend") return "postgres";
      return key === "cloud_backup_schedule" ? "daily" : null;
    });
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "b", cloud_backup_access_key: "a", cloud_backup_passphrase: "p",
    });
    await checkScheduledCloudBackup();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("does nothing when schedule is manual", async () => {
    mockSettingsRepo.get.mockResolvedValue("manual");
    await checkScheduledCloudBackup();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("does nothing when not configured", async () => {
    // schedule=daily but config incomplete
    mockSettingsRepo.get.mockImplementation(async (key: string) => {
      if (key === "cloud_backup_schedule") return "daily";
      return null;
    });
    mockSettingsRepo.getMultiple.mockResolvedValue({});
    await checkScheduledCloudBackup();
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});

// ── uploadCloudBackup ───────────────────────────────────────────────────────

it("uses Tauri's camelCase arguments for the connection check before restore", async () => {
  mockInvoke.mockResolvedValueOnce({ success: true, message: "ok" });
  await testCloudConnection({ endpoint: "local", region: "test", bucket: "b", access_key: "a", secret_key: "s" });
  expect(mockInvoke).toHaveBeenCalledWith("cloud_backup_test_connection", {
    endpoint: "local", region: "test", bucket: "b", accessKey: "a", secretKey: "s",
  });
});

describe("native temporary AWS login", () => {
  const saved = {
    cloud_backup_auth: "aws-login", cloud_backup_aws_profile: "shop-test",
    cloud_backup_bucket: "shop-backups", cloud_backup_passphrase: "fixture",
  };
  const location = { endpoint: "", region: "us-east-1", bucket: "shop-backups" };
  const profile = { ...location, aws_profile: "shop-test", access_key: "", secret_key: "" };
  const config = { ...profile, passphrase: "fixture" };

  beforeEach(() => { mockSettingsRepo.getMultiple.mockResolvedValue(saved); });

  it("keeps an interrupted settings change inactive instead of mixing credentials", async () => {
    const batch = vi.spyOn(credentialVault, "setMultiple").mockRejectedValueOnce(new Error("interrupted"));
    try {
      await expect(saveCloudSettings(saved)).rejects.toThrow("interrupted");
      expect(mockSettingsRepo.set).toHaveBeenCalledWith("cloud_backup_auth", "pending");
      expect(Object.keys(batch.mock.calls[0][0]).at(-1)).toBe("cloud_backup_auth");
      mockSettingsRepo.getMultiple.mockResolvedValue({ ...saved, cloud_backup_auth: "pending" });
      expect(await getCloudConfig()).toBeNull();
    } finally {
      batch.mockRestore();
    }
  });

  it("sends only a profile selector to the native connection check", async () => {
    expect(await getCloudConfig()).toEqual(config);
    mockInvoke.mockResolvedValueOnce({ success: true, message: "ok" });
    expect((await testCloudConnection(profile)).ok).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("cloud_backup_test_connection", {
      ...location, awsProfile: "shop-test", accessKey: "", secretKey: "",
    });
  });

  it.each([
    { cloud_backup_aws_profile: "" }, { cloud_backup_aws_profile: "default" },
    { cloud_backup_aws_profile: "--bad" }, { cloud_backup_endpoint: "https://example.org" },
    { cloud_backup_access_key: "old" }, { cloud_backup_secret_key: "old" },
    { cloud_backup_auth: "unknown", cloud_backup_access_key: "old" },
    { cloud_backup_auth: "keys", cloud_backup_access_key: "old" },
  ])("does not fall back or redirect: %j", async override => {
    mockSettingsRepo.getMultiple.mockResolvedValue(Object.assign({} as Record<string, string>, saved, override));
    expect(await getCloudConfig()).toBeNull();
    expect((await uploadCloudBackup()).success).toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("uses a fresh profile selection for each upload, list and restore, not apply", async () => {
    const recovery = { included: 2, missing: [], external: [] };
    mockInvoke.mockResolvedValueOnce({ success: true, recovery }).mockResolvedValueOnce([])
      .mockResolvedValueOnce({ rid: 31, records: { customers: 6, orders: 8, designs: 8 }, recovery })
      .mockRejectedValueOnce("stop before write");
    expect((await uploadCloudBackup({ recovery: config })).success).toBe(true);
    await listCloudBackups();
    await restoreCloudBackup("test.recovery.enc", undefined, async () => true);
    expect(mockInvoke.mock.calls).toEqual([
      ["cloud_backup_upload", { dbPath: expect.any(String), config, recovery: true }],
      ["cloud_backup_list", { request: { ...profile, prefix: expect.any(String) } }],
      ["cloud_backup_restore", { request: { ...config, object_key: "test.recovery.enc", phase: "download" } }],
      ["cloud_backup_restore", { request: { phase: "apply", rid: 31 } }],
    ]);
    expect(mockSettingsRepo.set).not.toHaveBeenCalled();
  });

  it("requires new upload consent after a profile switch", async () => {
    const result = await uploadCloudBackup({ recovery: { ...config, aws_profile: "other" } });
    expect(result.message).toMatch(/settings changed/i);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("reports a signed-out session instead of an empty list or a successful schedule", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({ ...saved, cloud_backup_schedule: "daily" });
    mockSettingsRepo.get.mockImplementation(async k => k === "cloud_backup_schedule" ? "daily" : null);
    const expired = "AWS login expired. Sign in again.";
    mockInvoke.mockRejectedValueOnce(expired).mockRejectedValueOnce(expired).mockRejectedValueOnce(expired);
    expect(await testCloudConnection(profile)).toEqual({ ok: false, message: expired });
    await expect(listCloudBackups()).rejects.toThrow(expired);
    await checkScheduledCloudBackup();
    expect(mockInvoke).toHaveBeenLastCalledWith("cloud_backup_upload", { config, dbPath: expect.any(String) });
    expect(mockSettingsRepo.set).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("cloud_backup_log"), ["unknown", 0, "failed", expired]);
  });
});

describe("uploadCloudBackup", () => {
  const approved = { bucket: "b", region: "us-east-1", endpoint: "", access_key: "a", secret_key: "", passphrase: "p" };

  it("never redirects an approved recovery to storage changed behind the form", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "other", cloud_backup_access_key: "a", cloud_backup_passphrase: "p",
    });
    mockInvoke.mockResolvedValue({ success: true, object_key: "unexpected.db.enc", size_bytes: 1 });
    const result = await uploadCloudBackup({ recovery: approved });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(result.message).toMatch(/settings changed/i);
  });

  it("requires per-upload opt-in and never changes the database schedule for a recovery upload", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_schedule: "daily",
      cloud_backup_bucket: "b", cloud_backup_access_key: "a", cloud_backup_passphrase: "p",
    });
    mockSettingsRepo.get.mockImplementation(async key => key === "cloud_backup_schedule" ? "daily" : null);
    mockInvoke.mockResolvedValue({ success: true, object_key: "now.recovery.enc", size_bytes: 1,
      recovery: { included: 2, missing: ["images/proof.svg"], external: ["/other.exp"] } });
    const result = await uploadCloudBackup({ recovery: approved });
    expect(mockInvoke).toHaveBeenCalledWith("cloud_backup_upload", expect.objectContaining({ recovery: true }));
    expect(result.needsAttention).toBe(true);
    expect(result.message).toMatch(/2 managed files.*1 missing.*1 external/i);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("cloud_backup_log"), [
      "now.recovery.enc", 1, "success", result.message,
    ]);
    expect(mockSettingsRepo.set).not.toHaveBeenCalled();
    mockInvoke.mockResolvedValue({ success: true, object_key: "now.db.enc", size_bytes: 1 });
    await uploadCloudBackup();
    await checkScheduledCloudBackup();
    expect(mockInvoke).toHaveBeenCalledTimes(3);
    for (const [, args] of mockInvoke.mock.calls.slice(1)) {
      expect(args).not.toHaveProperty("recovery", true);
    }
  });

  it("does not advance the backup clock on an unsuccessful result", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "b", cloud_backup_access_key: "a", cloud_backup_passphrase: "p",
    });
    mockInvoke.mockResolvedValueOnce({ success: false, message: "failed" });
    await uploadCloudBackup();
    expect(mockSettingsRepo.set).not.toHaveBeenCalled();
  });

  it("returns error when not configured", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({});
    const result = await uploadCloudBackup();
    expect(result.success).toBe(false);
    expect(result.message).toContain("not configured");
  });

  it("uploads the database from the app config dir (issue #25)", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "b",
      cloud_backup_access_key: "ak",
      cloud_backup_secret_key: "sk",
      cloud_backup_passphrase: "pp",
    });
    mockInvoke.mockResolvedValue({ success: true, message: "ok", object_key: "k", size_bytes: 1 });
    await uploadCloudBackup();
    expect(mockInvoke).toHaveBeenCalledWith(
      "cloud_backup_upload",
      expect.objectContaining({ dbPath: expect.stringMatching(/^\/mock\/appconfig\/.+\.db$/) }),
    );
  });
});

describe("restoreCloudBackup", () => {
  const records = { customers: 6, orders: 8, designs: 8 };
  const approve = async () => true;
  const restoreDatabase = () => restoreCloudBackup("old.db.enc", undefined, approve);
  const applied = {
    size_bytes: 4096,
    previous_database: "/saved/previous.db",
    report: {
      databaseRestored: true, credentialsChecked: true, vaultKey: "kept_local",
      credentialsNeedingReentry: ["smtp_password"], warnings: [],
    },
  };

  beforeEach(() => {
    mockInvoke.mockReset();
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "test", cloud_backup_access_key: "test",
      cloud_backup_secret_key: "test", cloud_backup_passphrase: "test",
    });
  });

  it("does not report success when the reopened shop lacks the selected records", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7, records }).mockResolvedValueOnce(applied);
    mockQuery.mockResolvedValueOnce([{ ...records, customers: 0 }]);
    const result = await restoreCloudBackup("demo.db.enc", undefined, approve);
    expect(initDatabase).toHaveBeenCalledOnce();
    expect(result.success).toBe(false);
    expect(result.message).toMatch(/counts.*do not match/i);
    expect(result.restartRequired).toBe(true);
    expect(result.message).toContain(applied.previous_database);
    expect(result.message).not.toContain("Backup restored.");
    expect(discard).not.toHaveBeenCalled();
  });

  it("won't apply a database without explicit approval of its contents", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7, records }).mockResolvedValueOnce(applied);
    const result = await restoreCloudBackup("empty.db.enc");
    expect(result.success).toBe(false);
    expect(closeDatabase).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledOnce();
  });

  it("discards an unusable preview without asking to replace the shop", async () => {
    const review = vi.fn(approve);
    mockInvoke.mockResolvedValueOnce({ rid: 7, records: { ...records, orders: -1 } });
    const result = await restoreCloudBackup("demo.db.enc", undefined, review);
    expect(result.message).toMatch(/preview/i);
    expect(review).not.toHaveBeenCalled();
    expect(closeDatabase).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledOnce();
  });

  it("preserves the previous-database path when the app cannot read back counts", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7, records }).mockResolvedValueOnce(applied);
    mockQuery.mockRejectedValueOnce(new Error("read interrupted"));
    const result = await restoreDatabase();
    expect(result.success).toBe(false);
    expect(result.restartRequired).toBe(true);
    expect(result.message).toMatch(/could not verify/i);
    expect(result.message).toContain(applied.previous_database);
  });

  it("requires review of a recovery manifest before closing the shop", async () => {
    const recovery = { included: 2, external: ["/proof.pdf"], missing: ["images/gone.svg"] };
    mockInvoke.mockResolvedValueOnce({ rid: 7, records, recovery });
    const review = vi.fn(async () => false);
    const result = await restoreCloudBackup("shop.recovery.enc", undefined, review);
    expect(review).toHaveBeenCalledWith(records, recovery);
    expect(setTrustedWorkstationUserId).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
    expect(closeDatabase).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledOnce();
  });

  it("will not accept a database-only download for an advertised recovery", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7 });
    const result = await restoreCloudBackup("shop.recovery.enc");
    expect(result.message).toMatch(/format/i);
    expect(closeDatabase).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledOnce();
  });

  it("reports restored coverage and omissions separately from credentials", async () => {
    const recovery = { included: 2, missing: [], external: ["/other.exp"] };
    mockInvoke.mockResolvedValueOnce({ rid: 7, records, recovery }).mockResolvedValueOnce(applied);
    mockQuery.mockResolvedValueOnce([records]);
    const result = await restoreCloudBackup("shop.recovery.enc", undefined, async () => true);
    expect(result.success).toBe(true);
    expect(result.message).toMatch(/2 managed files.*1 external/i);
    expect(result.message).not.toMatch(/artwork and stitch files were not restored/i);
    expect(result.message).toMatch(/re-enter/i);
    expect(result.recovery).toEqual(recovery);
    expect(setTrustedWorkstationUserId).toHaveBeenCalledWith(null);
    expect(vi.mocked(setTrustedWorkstationUserId).mock.invocationCallOrder[0]).toBeLessThan(
      mockInvoke.mock.invocationCallOrder[1],
    );
  });

  it("keeps the live shop open when a download fails", async () => {
    mockInvoke.mockRejectedValueOnce("Decryption failed — wrong passphrase or corrupted data");
    const result = await restoreCloudBackup("old.db.enc");
    expect(result.success).toBe(false);
    expect(result.message).toContain("wrong passphrase");
    expect(closeDatabase).not.toHaveBeenCalled();
    expect(initDatabase).not.toHaveBeenCalled();
  });

  it("discards an interrupted download and blocks overlapping retries", async () => {
    const controller = new AbortController();
    const pending = Promise.withResolvers<unknown>();
    mockInvoke.mockReturnValueOnce(pending.promise);
    const attempt = restoreCloudBackup("old.db.enc", controller.signal);
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledOnce());
    controller.abort();
    const retry = await restoreCloudBackup("other.db.enc");
    pending.resolve({ rid: 7 });
    expect((await attempt).success).toBe(false);
    expect(retry.message).toMatch(/in progress/);
    expect(mockInvoke).toHaveBeenCalledOnce();
    expect(discard).toHaveBeenCalledOnce();
    expect(closeDatabase).not.toHaveBeenCalled();
  });

  it("reopens only after an explicit native refusal", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7, records }).mockResolvedValueOnce({ refused: "snapshot failed" });
    const result = await restoreDatabase();
    expect(result.message).toContain("snapshot failed");
    expect(result.restartRequired).toBe(false);
    expect(initDatabase).toHaveBeenCalledOnce();
  });

  it("does not reopen or allow a second restore after losing an apply response", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7, records }).mockRejectedValueOnce("reply lost");
    discard.mockRejectedValueOnce("already consumed");
    const result = await restoreDatabase();
    expect(initDatabase).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
    expect(result.restartRequired).toBe(true);
    expect(result.message).toMatch(/may have changed.*restart/i);
    expect(discard).toHaveBeenCalledOnce();
    const retry = await restoreDatabase();
    expect(retry.message).toMatch(/restart/i);
    expect(mockInvoke).toHaveBeenCalledTimes(2);
    const db = await vi.importActual<typeof import("./database")>("./database");
    await expect(db.query("SELECT 1")).rejects.toThrow(/restart/i);
    await expect(db.initDatabase()).rejects.toThrow(/restart/i);
  });

  it("preserves the original error if releasing a download also fails", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7, records });
    vi.mocked(closeDatabase).mockRejectedValueOnce(new Error("database still busy"));
    discard.mockRejectedValueOnce("resource unavailable");
    const result = await restoreDatabase();
    expect(result.message).toContain("database still busy");
    expect(mockInvoke).toHaveBeenCalledOnce();
    expect(discard).toHaveBeenCalledOnce();
  });

  it("reports an applied database that failed to reopen, not success", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7, records }).mockResolvedValueOnce(applied);
    vi.mocked(initDatabase).mockRejectedValueOnce(new Error("locked"));
    const result = await restoreDatabase();
    expect(result.success).toBe(false);
    expect(result.message).toMatch(/replaced.*could not be reopened.*locked.*restart/is);
    expect(result.message).toContain(applied.previous_database);
    expect(discard).not.toHaveBeenCalled();
    expect(initDatabase).toHaveBeenCalledOnce();
  });

  it("surfaces both an apply failure and the failed reopen", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7, records }).mockResolvedValueOnce({ refused: "snapshot failed" });
    vi.mocked(initDatabase).mockRejectedValueOnce(new Error("locked"));
    const result = await restoreDatabase();
    expect(result.success).toBe(false);
    expect(result.message).toMatch(/snapshot failed.*locked.*restart/is);
  });

  it("shows credential guidance and file omissions after reopening", async () => {
    mockInvoke.mockResolvedValueOnce({ rid: 7, records }).mockResolvedValueOnce(applied);
    mockQuery.mockResolvedValueOnce([records]);
    const result = await restoreDatabase();
    expect(result.message).toContain("6 customers, 8 orders, 8 designs");
    expect(mockInvoke).toHaveBeenLastCalledWith("cloud_backup_restore", { request: { phase: "apply", rid: 7 } });
    expect(result.success).toBe(true);
    expect(result.message).toMatch(/re-enter.*SMTP/);
    expect(result.message).toMatch(/artwork.*stitch files.*not restored/i);
    expect(result.message).toContain(applied.previous_database);
  });

  it("does not switch away from PostgreSQL or upload the dormant SQLite shop", async () => {
    mockInvoke.mockResolvedValue({ success: true, message: "uploaded", object_key: "k", size_bytes: 1 });
    vi.mocked(getActiveConfig).mockReturnValue({ backend: "postgres" });
    try {
      mockSettingsRepo.get.mockImplementation(async key => key === "cloud_backup_schedule" ? "daily" : null);
      await checkScheduledCloudBackup();
      expect(mockInvoke).not.toHaveBeenCalled();
      expect((await uploadCloudBackup()).message).toMatch(/PostgreSQL/);
      expect((await restoreCloudBackup("old.db.enc")).message).toMatch(/PostgreSQL/);
      expect(mockInvoke).not.toHaveBeenCalled();
      expect(closeDatabase).not.toHaveBeenCalled();
      expect(initDatabase).not.toHaveBeenCalled();
    } finally {
      vi.mocked(getActiveConfig).mockReturnValue({ backend: "sqlite" });
    }
  });

  it("does not reopen or report a timeout while a native write can still land", async () => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<unknown>();
    const done = vi.fn();
    try {
      mockInvoke.mockImplementation(async (_, args: any) =>
        args.request.phase === "download" ? { rid: 7, records } : pending.promise,
      );
      const result = restoreDatabase().then(done);
      await vi.advanceTimersByTimeAsync(120_001);
      expect(closeDatabase).toHaveBeenCalledOnce();
      expect(initDatabase).not.toHaveBeenCalled();
      expect(done).not.toHaveBeenCalled();
      pending.resolve({ refused: "Could not preserve the previous database" });
      await result;
      expect(initDatabase).toHaveBeenCalledWith({ backend: "sqlite" });
      expect(done).toHaveBeenCalledWith(expect.objectContaining({
        success: false, message: expect.stringContaining("previous database"),
      }));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("cloud snapshot selection", () => {
  it("sorts all formats newest first by storage time, not filename, size or listing order", async () => {
    mockSettingsRepo.getMultiple.mockResolvedValue({
      cloud_backup_bucket: "test", cloud_backup_access_key: "test", cloud_backup_passphrase: "test",
    });
    const entries = [
      ["old.db.enc", "2026-12-22T19:00:01.311Z"],
      ["unknown.db.enc", ""],
      ["a.db.enc", "2026-12-22T19:03:17.97Z"],
      ["z.recovery.enc", "2026-12-22T14:00:21.438-05:00"],
    ].map(([key, last_modified]) => ({ key, last_modified, size_bytes: 262204 }));
    mockInvoke.mockResolvedValueOnce(entries);
    expect((await listCloudBackups()).map(b => b.key)).toEqual([
      "a.db.enc", "z.recovery.enc", "old.db.enc", "unknown.db.enc",
    ]);
  });
});

// ── History ─────────────────────────────────────────────────────────────────

describe("getCloudBackupHistory", () => {
  it("queries cloud_backup_log with default limit", async () => {
    mockQuery.mockResolvedValue([]);
    await getCloudBackupHistory();
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("cloud_backup_log"),
      [20]
    );
  });

  it("passes custom limit", async () => {
    mockQuery.mockResolvedValue([]);
    await getCloudBackupHistory(5);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("cloud_backup_log"),
      [5]
    );
  });
});

// ── formatBytes ─────────────────────────────────────────────────────────────

describe("formatBytes", () => {
  it("formats 0 bytes", () => {
    expect(formatBytes(0)).toBe("0 B");
  });

  it("formats bytes", () => {
    expect(formatBytes(500)).toBe("500.0 B");
  });

  it("formats kilobytes", () => {
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
  });

  it("formats megabytes", () => {
    expect(formatBytes(1048576)).toBe("1.0 MB");
    expect(formatBytes(5242880)).toBe("5.0 MB");
  });

  it("formats gigabytes", () => {
    expect(formatBytes(1073741824)).toBe("1.0 GB");
  });
});
