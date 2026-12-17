/**
 * Tests for full-backup restore error surfacing (#171).
 *
 * The regression: on restore failure the fallback initDatabase() error was
 * swallowed via `.catch(() => {})`, so the caller never learned the app might
 * have no working DB connection. applyFullBackupRestore now surfaces it.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const core = vi.hoisted(() => ({ invoke: vi.fn() }));
const database = vi.hoisted(() => ({
  query: vi.fn(),
  execute: vi.fn(),
  closeDatabase: vi.fn(),
  getActiveConfig: vi.fn(() => ({})),
  initDatabase: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => core);
vi.mock("./database", () => database);
// Stub the remaining tauri modules imported by backup.ts so it loads under node.
vi.mock("@tauri-apps/plugin-fs", () => ({
  copyFile: vi.fn(), exists: vi.fn(), mkdir: vi.fn(), readDir: vi.fn(),
  remove: vi.fn(), BaseDirectory: { AppData: 1 },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn(), open: vi.fn(), ask: vi.fn() }));
vi.mock("@tauri-apps/api/path", () => ({
  appDataDir: vi.fn(async () => "/home/u/.local/share/app"),
  appConfigDir: vi.fn(async () => "/home/u/.config/app"),
  join: vi.fn(async (...parts: string[]) => parts.join("/")),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));
vi.mock("./databaseAdapter", () => ({ DB_FILENAME: "test.db" }));
const localEncryption = vi.hoisted(() => ({ clearKeyCache: vi.fn() }));
vi.mock("./localEncryption", () => localEncryption);

import {
  applyFullBackupRestore,
  createBackup,
  describeRestoreReport,
  exportBackup,
  type FullRestoreReport,
} from "./backup";
import { save } from "@tauri-apps/plugin-dialog";

beforeEach(() => {
  core.invoke.mockReset();
  database.initDatabase.mockReset();
  localEncryption.clearKeyCache.mockReset();
});

const cleanReport: FullRestoreReport = {
  databaseRestored: true,
  vaultKey: "kept_local",
  credentialsChecked: true,
  credentialsNeedingReentry: [],
  warnings: [],
};

describe("applyFullBackupRestore", () => {
  it("reopens the DB and returns the restore report", async () => {
    core.invoke.mockResolvedValue(cleanReport);
    database.initDatabase.mockResolvedValue(undefined);

    await expect(applyFullBackupRestore("/tmp/b.zip", {})).resolves.toEqual(cleanReport);
    expect(core.invoke).toHaveBeenCalledWith("import_full_backup", { source: "/tmp/b.zip" });
    expect(database.initDatabase).toHaveBeenCalledTimes(1);
  });

  it("throws the original restore error when the DB reopens successfully", async () => {
    core.invoke.mockRejectedValue(new Error("bad zip"));
    database.initDatabase.mockResolvedValue(undefined); // fallback reopen works

    await expect(applyFullBackupRestore("/tmp/b.zip", {})).rejects.toThrow("bad zip");
    // Fallback reopen was attempted once.
    expect(database.initDatabase).toHaveBeenCalledTimes(1);
  });

  it("surfaces BOTH failures when the DB cannot be reopened after a failed restore", async () => {
    core.invoke.mockRejectedValue(new Error("bad zip"));
    database.initDatabase.mockRejectedValue(new Error("db locked"));

    await expect(applyFullBackupRestore("/tmp/b.zip", {})).rejects.toThrow(
      /Restore failed \(bad zip\).*could not be reopened.*\(db locked\).*restart/s,
    );
  });
});

// Issue #25: on Linux the database is in the app CONFIG dir, not AppData.
describe("database file location", () => {
  it("createBackup copies the database from the config dir into AppData/backups", async () => {
    core.invoke.mockResolvedValue(undefined);
    await createBackup();
    const [cmd, args] = core.invoke.mock.calls[0];
    expect(cmd).toBe("copy_file_to");
    expect(args.source).toBe("/home/u/.config/app/test.db");
    expect(args.destination).toMatch(/^\/home\/u\/\.local\/share\/app\/backups\/backup_.*\.db$/);
  });

  it("exportBackup exports the database from the config dir", async () => {
    vi.mocked(save).mockResolvedValue("/tmp/out.db");
    core.invoke.mockResolvedValue(undefined);
    await exportBackup();
    expect(core.invoke).toHaveBeenCalledWith("copy_file_to", {
      source: "/home/u/.config/app/test.db",
      destination: "/tmp/out.db",
    });
  });
});

// GHSA-72fj-j5w2-7m8m: full backups no longer carry the credential key.
describe("restore and the credential key", () => {
  it("drops the cached credential key so a key restored from an older backup is used", async () => {
    core.invoke.mockResolvedValue({ ...cleanReport, vaultKey: "restored_from_backup" });
    database.initDatabase.mockResolvedValue(undefined);

    await applyFullBackupRestore("/tmp/b.zip", {});

    expect(localEncryption.clearKeyCache).toHaveBeenCalled();
    // Cleared before the database reopens and anything decrypts again.
    expect(localEncryption.clearKeyCache.mock.invocationCallOrder[0]).toBeLessThan(
      database.initDatabase.mock.invocationCallOrder[0],
    );
  });
});

describe("describeRestoreReport", () => {
  it("reports a plain success when every saved credential is readable", () => {
    const { message, needsAttention } = describeRestoreReport(cleanReport);
    expect(message).toMatch(/restored/i);
    expect(message).not.toMatch(/re-enter/i);
    expect(needsAttention).toBe(false);
  });

  it("names each credential the user must re-enter, with readable labels", () => {
    const { message, needsAttention } = describeRestoreReport({
      ...cleanReport,
      credentialsNeedingReentry: ["ai_anthropic_key", "smtp_password", "some_future_key"],
    });
    expect(needsAttention).toBe(true);
    expect(message).toMatch(/re-enter/i);
    expect(message).toContain("Settings");
    expect(message).toContain("email (SMTP) password");
    expect(message).toContain("Anthropic API key");
    expect(message).toContain("some_future_key");
  });

  it("asks the user to check credentials when they could not be checked", () => {
    const { message, needsAttention } = describeRestoreReport({
      ...cleanReport,
      credentialsChecked: false,
      warnings: ["Could not check stored credentials: no such table: settings"],
    });
    expect(needsAttention).toBe(true);
    expect(message).toMatch(/could not check/i);
    expect(message).toContain("no such table");
  });

  it("explains that this computer's saved passwords were kept when an old key was ignored", () => {
    const { message, needsAttention } = describeRestoreReport({
      ...cleanReport,
      databaseRestored: false,
      credentialsChecked: false,
      vaultKey: "ignored_backup_key",
    });
    expect(needsAttention).toBe(false);
    expect(message).toMatch(/did not include a database/i);
    expect(message).toMatch(/saved passwords on this computer were kept/i);
  });
});
