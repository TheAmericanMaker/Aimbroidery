import { expect, it, vi } from "vitest";
import { writeFile } from "@tauri-apps/plugin-fs";
import { execute } from "./database";
import { deleteImage, saveImage, saveLogoFile } from "./images";

vi.mock("@tauri-apps/plugin-fs", () => ({ BaseDirectory: { AppData: 1 }, exists: async () => true, writeFile: vi.fn() }));
vi.mock("./database", () => ({ execute: vi.fn(async () => ({ lastInsertId: 4 })) }));

it("does not save a broken photo link or replace the primary when storage fails", async () => {
  const file = new File(["fictional image"], "sample.png", { type: "image/png" });
  vi.mocked(writeFile).mockRejectedValueOnce(new Error("disk full"));
  await expect(saveImage("design", 1, file, true)).rejects.toThrow(/disk full/);
  expect(execute).not.toHaveBeenCalled();
});

it("never overwrites another historical photo or the shop logo on reimport", async () => {
  vi.mocked(writeFile).mockReset().mockResolvedValue(undefined);
  const file = new File(["new artwork"], "art.png");
  await saveImage("design", 1, file);
  await saveLogoFile(file);
  const writes = vi.mocked(writeFile).mock.calls;
  expect(writes[0][0]).not.toBe(writes[1][0]);
  for (const [path, , options] of writes) {
    expect(path).toMatch(/^images\/[^/]+\.png$/);
    expect(options?.createNew).toBe(true);
  }
});

it("clears the matching legacy sew-out reference before deleting a photo to prevent re-import", async () => {
  vi.mocked(execute).mockClear();
  await deleteImage(71);
  expect(execute).toHaveBeenNthCalledWith(1, expect.stringMatching(/UPDATE sew_outs.*photo_path.*NULL.*entity_type.*sew_out.*file_path/is), [71]);
  expect(execute).toHaveBeenNthCalledWith(2, expect.stringContaining("DELETE FROM images"), [71]);
});
