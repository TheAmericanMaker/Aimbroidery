import { appConfigDir, join } from "@tauri-apps/api/path";
import { DB_FILENAME } from "./databaseAdapter";

/**
 * Absolute path of the local SQLite database file.
 *
 * tauri-plugin-sql opens `sqlite:<name>` relative to the app CONFIG dir, not
 * the app DATA dir. Those are the same folder on Windows and macOS but differ
 * on Linux (~/.config/<id> vs ~/.local/share/<id>). Anything that copies,
 * uploads or replaces the database file must use this path, never
 * `appDataDir()`. The Rust side mirrors this in `database_dir()` (lib.rs).
 */
export async function getDatabaseFilePath(): Promise<string> {
  return join(await appConfigDir(), DB_FILENAME);
}
