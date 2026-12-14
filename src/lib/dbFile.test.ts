import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/path", () => ({
  appConfigDir: vi.fn(async () => "/home/u/.config/app"),
  join: vi.fn(async (...parts: string[]) => parts.join("/")),
}));

import { DB_FILENAME } from "./databaseAdapter";
import { getDatabaseFilePath } from "./dbFile";

describe("database file location (issue #25)", () => {
  it("resolves against the app config dir, where tauri-plugin-sql opens it", async () => {
    expect(await getDatabaseFilePath()).toBe(`/home/u/.config/app/${DB_FILENAME}`);
  });

  it("matches the Rust side's file name and directory", () => {
    const lib = readFileSync("src-tauri/src/lib.rs", "utf8");
    expect(lib).toContain(`pub(crate) const DB_FILENAME: &str = "${DB_FILENAME}";`);
    expect(lib).toMatch(/fn database_dir[\s\S]{0,200}app_config_dir\(\)/);
  });

  it("no frontend code builds the database path from appDataDir", () => {
    for (const f of ["src/lib/backup.ts", "src/lib/cloudBackup.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/join\(\s*\w+\s*,\s*DB_FILE/);
      expect(src, f).not.toMatch(/BaseDirectory\.AppData[^\n]*\n?[^\n]*DB_FILE/);
    }
  });
});
