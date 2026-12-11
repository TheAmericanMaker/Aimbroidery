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
vi.mock("@tauri-apps/api/path", () => ({ appDataDir: vi.fn(), join: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));
vi.mock("./databaseAdapter", () => ({ DB_FILENAME: "test.db" }));

import { applyFullBackupRestore } from "./backup";

beforeEach(() => {
  core.invoke.mockReset();
  database.initDatabase.mockReset();
});

describe("applyFullBackupRestore", () => {
  it("reopens the DB and resolves on a successful restore", async () => {
    core.invoke.mockResolvedValue(undefined);
    database.initDatabase.mockResolvedValue(undefined);

    await expect(applyFullBackupRestore("/tmp/b.zip", {})).resolves.toBeUndefined();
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
