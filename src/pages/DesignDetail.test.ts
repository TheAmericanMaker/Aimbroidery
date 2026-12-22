/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { it, expect, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { DesignDetail } from "./DesignDetail";
import { designRepo } from "../lib/repositories";
import { writeFile } from "@tauri-apps/plugin-fs";

const toast = vi.hoisted(() => vi.fn());
vi.mock("../lib/repositories", () => ({
  settingsRepo: { get: async () => null },
  designRepo: {
    getWithCustomer: async () => ({ id: 11, name: "Test", status: "approved" }),
    getVersions: async () => [{ id: 7, version_number: 1 }],
    getFiles: async () => [], getProfiles: async () => [], getApprovals: async () => [],
    getSewOuts: async () => [{ id: 18, version_number: 1, result: "pass" }], createFile: vi.fn(), patchMetadata: vi.fn(),
  },
}));
vi.mock("../lib/store", () => ({ useAppStore: () => null }));
vi.mock("../lib/images", () => ({ getEntityImages: async () => [] }));
vi.mock("../components/StatusHistory", () => ({ StatusHistory: () => null }));
vi.mock("../components/ConfirmDialog", () => ({ useConfirm: vi.fn(), usePromptDialog: () => async () => "" }));
vi.mock("../components/Toast", () => ({ useToast: () => ({ addToast: toast }) }));
vi.mock("../lib/debugLogger", () => ({ debugLog: { system: vi.fn() } }));
vi.mock("../lib/email", () => ({}));
vi.mock("@tauri-apps/plugin-fs", () => ({ BaseDirectory: { AppData: 1 }, exists: async () => true, writeFile: vi.fn() }));

it("shows saved sew-out photos and does not record an unwritten stitch file", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ["/designs/11"] },
      createElement(Routes, null, createElement(Route, { path: "/designs/:id", element: createElement(DesignDetail) })))));
    const input = container.querySelector<HTMLInputElement>('input[accept*=".exp"]')!;
    const file = { name: "v1.exp", arrayBuffer: async () => new Uint8Array([2, 3]).buffer };
    Object.defineProperty(input, "files", { value: [file] });
    vi.mocked(writeFile).mockRejectedValueOnce(new Error("disk full"));
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(writeFile).toHaveBeenCalledOnce());
    expect(designRepo.createFile).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("error", expect.stringMatching(/not saved/i));
    expect(container.querySelectorAll('input[accept="image/*"]')).toHaveLength(2);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
