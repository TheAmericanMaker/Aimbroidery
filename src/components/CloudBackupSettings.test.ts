/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { closeDatabase, initDatabase, query } from "../lib/database";
import { CloudBackupSettings } from "./CloudBackupSettings";

const discard = vi.hoisted(() => vi.fn(async () => {}));
const remove = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@tauri-apps/plugin-fs", () => ({ BaseDirectory: { AppData: 1 }, exists: async () => true, remove }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Resource: class { close = discard; } }));
vi.mock("../lib/credentialVault", () => ({ credentialVault: { getMultiple: async () => ({
  cloud_backup_bucket: "test", cloud_backup_access_key: "test", cloud_backup_passphrase: "test",
}) } }));
vi.mock("../lib/database", () => ({
  query: vi.fn(), closeDatabase: vi.fn(), initDatabase: vi.fn(), getActiveConfig: () => ({ backend: "sqlite" }),
}));

it("previews the selected equal-size backup before replacing the shop and lets the user cancel", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const click = async (label: string, index = 0) => {
    const button = [...container.querySelectorAll("button")].filter(b => b.textContent?.trim() === label)[index];
    expect(button, label).toBeDefined();
    await act(async () => button.click());
  };
  const older = { key: "shop/empty.db.enc", last_modified: "2026-12-22T19:00:01.311Z", size_bytes: 262204 };
  const newer = { ...older, key: "shop/demo.db.enc", last_modified: "2026-12-22T19:00:21.438Z" };
  vi.mocked(query).mockResolvedValue([]);
  vi.mocked(invoke).mockResolvedValueOnce([older, newer])
    .mockResolvedValueOnce({ rid: 8, records: { customers: 0, orders: 0, designs: 0 } })
    .mockResolvedValueOnce({ rid: 9, records: { customers: 6, orders: 8, designs: 8 } });
  try {
    await act(async () => root.render(createElement(CloudBackupSettings)));
    await click("View Cloud Backups");
    await click("Review Database", 1);
    const review = () => container.querySelector('[aria-label="Review database"]')?.textContent;
    expect(review()).toContain(older.key);
    expect(review()).toMatch(/0 customers.*0 orders.*0 designs/);
    expect(review()).toMatch(/no customers/i);
    expect(closeDatabase).not.toHaveBeenCalled();
    await click("Cancel");
    expect(discard).toHaveBeenCalledOnce();
    expect(closeDatabase).not.toHaveBeenCalled();
    await click("Review Database");
    expect(review()).toContain(newer.key);
    expect(review()).toMatch(/6 customers.*8 orders.*8 designs/);
    expect(invoke).toHaveBeenLastCalledWith("cloud_backup_restore", {
      request: expect.objectContaining({ phase: "download", object_key: newer.key }),
    });
    await click("Cancel");
    expect(discard).toHaveBeenCalledTimes(2);
    expect(closeDatabase).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();

    vi.mocked(invoke).mockResolvedValueOnce({ rid: 10, records: { customers: 6, orders: 8, designs: 8 } })
      .mockRejectedValueOnce("lost reply");
    await click("Review Database");
    await click("Restore Database");
    expect(remove).toHaveBeenCalledWith("vault/file-backup.approval", { baseDir: 1 });
    expect(closeDatabase).toHaveBeenCalledOnce();
    expect(initDatabase).not.toHaveBeenCalled();
    expect(container.querySelector('[role="status"]')?.textContent).toMatch(/may have changed.*restart/i);
    expect([...container.querySelectorAll("button")].every(button => button.disabled)).toBe(true);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
