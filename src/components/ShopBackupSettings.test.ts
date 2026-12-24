/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CloudBackupSettings } from "./CloudBackupSettings";
import { saveCloudSettings, uploadCloudBackup } from "../lib/cloudBackup";

vi.mock("../lib/cloudBackup", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/cloudBackup")>(),
  getCloudBackupHistory: async () => [], listCloudBackups: async () => [],
  saveCloudSettings: vi.fn(), uploadCloudBackup: vi.fn(),
}));
vi.mock("../lib/credentialVault", () => ({ credentialVault: { getMultiple: async () => ({
  cloud_backup_bucket: "fictional-shop", cloud_backup_access_key: "sample", cloud_backup_passphrase: "fictional",
  cloud_backup_schedule: "weekly",
}) } }));

it("keeps existing schedules database-only until the shop confirms files for the displayed destination", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (name: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
  const click = async (name: string) => { await act(async () => button(name).click()); };
  const change = async (selector: string, value: string) => {
    const select = container.querySelector<HTMLSelectElement>(selector)!;
    await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  try {
    await act(async () => root.render(createElement(CloudBackupSettings)));
    const scope = 'select[aria-label="Backup contents"]';
    expect(container.querySelector<HTMLSelectElement>(scope)?.value).toBe("database");
    await change(scope, "files");
    await click("Save Settings");
    expect(container.textContent).toMatch(/weekly.*fictional-shop/i);
    expect(container.textContent).toMatch(/photos/i);
    expect(saveCloudSettings).not.toHaveBeenCalled();
    await click("Cancel");
    expect(saveCloudSettings).not.toHaveBeenCalled();
    expect(button("Cloud Backup Now").disabled).toBe(true);
    await click("Save Settings");
    await change('select[aria-label="Backup frequency"]', "daily");
    expect(button("Confirm File Backups")).toBeUndefined();
    await click("Save Settings");
    await click("Confirm File Backups");
    expect(saveCloudSettings).toHaveBeenCalledWith(expect.objectContaining({ cloud_backup_scope: "files", cloud_backup_schedule: "daily" }), true);
    expect(uploadCloudBackup).not.toHaveBeenCalled();
    vi.mocked(uploadCloudBackup).mockResolvedValueOnce({ success: true, message: "2 managed files included", object_key: "test.recovery.enc", size_bytes: 8200 });
    await click("Cloud Backup Now");
    expect(uploadCloudBackup).toHaveBeenCalledWith({ routine: expect.objectContaining({ bucket: "fictional-shop" }), scope: "files" });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
