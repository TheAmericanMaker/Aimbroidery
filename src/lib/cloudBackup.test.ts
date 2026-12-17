/**
 * Tests for the cloud backup module.
 *
 * Covers: config detection, schedule logic, history queries, formatBytes utility.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock dependencies
vi.mock("./database", () => ({
  query: vi.fn(),
  execute: vi.fn(),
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

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import {
  getCloudConfig,
  isCloudConfigured,
  getCloudBackupSchedule,
  getLastCloudBackupTime,
  getCloudBackupHistory,
  formatBytes,
  checkScheduledCloudBackup,
  uploadCloudBackup,
} from "./cloudBackup";
import { settingsRepo } from "./repositories";
import { query } from "./database";
import { invoke } from "@tauri-apps/api/core";

const mockSettingsRepo = vi.mocked(settingsRepo);
const mockQuery = vi.mocked(query);
const mockInvoke = vi.mocked(invoke);

beforeEach(() => {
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

describe("uploadCloudBackup", () => {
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
