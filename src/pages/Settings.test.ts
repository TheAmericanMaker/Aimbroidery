/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { Settings } from "./Settings";
import { settingsRepo } from "../lib/repositories";

vi.mock("../lib/repositories", () => ({
  settingsRepo: { getAll: vi.fn(), getMultiple: async () => ({}), setMultiple: vi.fn() },
}));
vi.mock("../lib/credentialVault", () => ({
  credentialVault: { get: async () => "", getMultiple: async () => ({}) },
}));
vi.mock("../lib/store", () => ({ useAppStore: () => ({ currentUser: null }) }));
vi.mock("../lib/backup", () => ({ getLastBackupTime: async () => null }));
vi.mock("../lib/ai/connectionTest", () => ({ testProviderConnection: vi.fn() }));

it("saves the page's edits without reverting a separately saved backup destination", async () => {
  const stored: Record<string, string> = {
    backup_interval: "manual",
    business_logo_path: "",
    cloud_backup_auth: "keys",
    cloud_backup_bucket: "old-bucket",
    cloud_backup_endpoint: "https://old.example.org",
    cloud_backup_schedule: "daily",
    cloud_backup_last_time: "earlier",
  };
  vi.mocked(settingsRepo.getAll).mockResolvedValue({ ...stored });
  vi.mocked(settingsRepo.setMultiple).mockImplementation(async (values) => {
    Object.assign(stored, values);
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const click = async (selector: string, label: string) => {
    const button = [...container.querySelectorAll<HTMLButtonElement>(selector)]
      .find((b) => b.textContent?.trim() === label);
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(Settings))));
    expect(settingsRepo.getAll).toHaveBeenCalled();
    // Independent saves from the cloud panel, the scheduler and a logo upload.
    const latest = {
      cloud_backup_auth: "aws-login",
      cloud_backup_aws_profile: "shop",
      cloud_backup_bucket: "new-bucket",
      cloud_backup_endpoint: "",
      cloud_backup_schedule: "weekly",
      cloud_backup_last_time: "now",
      business_logo_path: "images/new.png",
    };
    Object.assign(stored, latest);
    await click("#settings-backup button", "Database Backup");
    await click("#settings-backup button", "Daily");
    await click("button", "Save Settings");
    expect(stored).toEqual({ ...latest, backup_interval: "daily" });
    expect(settingsRepo.setMultiple).toHaveBeenCalledWith({ backup_interval: "daily" });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
