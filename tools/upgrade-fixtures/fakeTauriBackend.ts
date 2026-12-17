/**
 * Fake Tauri IPC backend for the SQLite upgrade regression tests.
 *
 * Installs `window.__TAURI_INTERNALS__.invoke`, the single hook that
 * `@tauri-apps/api/core` calls, so the app's real `@tauri-apps/plugin-sql`
 * and `@tauri-apps/plugin-fs` JavaScript packages run unmodified. Only the
 * Rust side of those plugins is replaced:
 *
 *   - `plugin:sql|*` runs against a real SQLite file through `node:sqlite`.
 *     It mirrors tauri-plugin-sql 2.7 (sqlx 0.9): `sqlite:<path>` resolves
 *     against the app config dir, the database is created when missing,
 *     arguments cross a JSON boundary, numbers bind as REAL (f64), strings as
 *     TEXT, null as NULL and any other JSON value as JSON text, `$N`
 *     placeholders bind by number, and result values decode by storage class
 *     (BLOB becomes an array of byte values).
 *   - `plugin:fs|exists/read_file/write_file/mkdir` read and write files under
 *     temporary AppData / AppConfig directories.
 *
 * Limits (documented in test-data/upgrade/README.md): one connection per
 * database instead of an sqlx pool, and Node's bundled SQLite build instead
 * of the app's bundled libsqlite3-sys build.
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, isAbsolute } from "node:path";

/** Values of `BaseDirectory` from `@tauri-apps/api/path` that the app uses. */
const BASE_DIRECTORY_APP_CONFIG = 13;
const BASE_DIRECTORY_APP_DATA = 14;

export interface FakeTauriDirs {
  /** Stands in for `app_config_dir()` (where tauri-plugin-sql puts SQLite files). */
  appConfigDir: string;
  /** Stands in for `app_data_dir()` (where the credential vault key lives). */
  appDataDir: string;
}

export interface FakeTauriBackend {
  /** Every IPC command name received, in order (useful for assertions). */
  commands: string[];
  /** Absolute paths of the SQLite files opened through `plugin:sql|load`. */
  openedDatabases: Map<string, string>;
  /** Close every open SQLite connection. */
  closeAll(): void;
  /** Remove the fake `window.__TAURI_INTERNALS__` hook. */
  uninstall(): void;
}

type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };

/** Simulates the JSON serialization that every IPC argument goes through. */
function throughIpc<T>(value: T): T {
  return value === undefined ? (value as T) : (JSON.parse(JSON.stringify(value)) as T);
}

function bindValue(value: JsonValue): string | number | null {
  if (value === null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number") return value; // node:sqlite binds JS numbers as REAL, like sqlx f64.
  return JSON.stringify(value); // sqlx encodes serde_json::Value as JSON text.
}

function decodeValue(value: unknown): unknown {
  if (value instanceof Uint8Array) return Array.from(value);
  return value;
}

function hasMultipleStatements(sql: string): boolean {
  const stripped = sql
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""')
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim()
    .replace(/;\s*$/, "");
  return stripped.includes(";");
}

function runStatement(db: DatabaseSync, sql: string, values: JsonValue[], mode: "run" | "all") {
  if (hasMultipleStatements(sql)) {
    if (values.length > 0) {
      throw new Error("fakeTauriBackend: bound values with multiple statements are not supported");
    }
    if (mode === "all") throw new Error("fakeTauriBackend: select with multiple statements is not supported");
    const before = Number(db.prepare("SELECT total_changes() AS n").get()!.n);
    db.exec(sql);
    const after = Number(db.prepare("SELECT total_changes() AS n").get()!.n);
    const last = Number(db.prepare("SELECT last_insert_rowid() AS n").get()!.n);
    return { changes: after - before, lastInsertRowid: last };
  }

  const stmt = db.prepare(sql);
  const bound = values.map(bindValue);
  const numbered = /[$?](\d+)/.exec(sql);
  if (numbered) {
    // sqlx binds `$N` / `?N` by number, so `$2` may appear twice or out of order.
    stmt.setAllowUnknownNamedParameters(true);
    const prefix = numbered[0][0];
    const named: Record<string, string | number | null> = {};
    bound.forEach((v, i) => {
      named[`${prefix}${i + 1}`] = v;
    });
    return mode === "run" ? stmt.run(named) : stmt.all(named);
  }
  return mode === "run" ? stmt.run(...bound) : stmt.all(...bound);
}

export function installFakeTauriBackend(dirs: FakeTauriDirs): FakeTauriBackend {
  const connections = new Map<string, DatabaseSync>();
  const openedDatabases = new Map<string, string>();
  const commands: string[] = [];

  function baseDir(options: { baseDir?: number } | undefined): string {
    switch (options?.baseDir) {
      case BASE_DIRECTORY_APP_DATA:
        return dirs.appDataDir;
      case BASE_DIRECTORY_APP_CONFIG:
        return dirs.appConfigDir;
      default:
        throw new Error(`fakeTauriBackend: unsupported baseDir ${String(options?.baseDir)}`);
    }
  }

  function fsPath(path: string, options: { baseDir?: number } | undefined): string {
    if (isAbsolute(path)) throw new Error(`fakeTauriBackend: absolute fs paths are not allowed (${path})`);
    return resolve(baseDir(options), path);
  }

  function connection(db: string): DatabaseSync {
    const conn = connections.get(db);
    if (!conn) throw new Error(`database ${db} not loaded`);
    return conn;
  }

  const handlers: Record<string, (args: any, options?: any) => unknown> = {
    "plugin:sql|load": ({ db, options }: { db: string; options?: { autoCreate?: boolean } }) => {
      const sep = db.indexOf(":");
      if (sep < 0 || db.slice(0, sep) !== "sqlite") {
        throw new Error(`invalid connection url: ${db}`);
      }
      const autoCreate = options?.autoCreate ?? true;
      // PathBuf::join semantics: an absolute path replaces the base.
      const file = resolve(dirs.appConfigDir, db.slice(sep + 1));
      if (!existsSync(file)) {
        if (!autoCreate) throw new Error(`database ${db} does not exist`);
        mkdirSync(dirname(file), { recursive: true });
      }
      connections.get(db)?.close();
      connections.set(db, new DatabaseSync(file));
      openedDatabases.set(db, file);
      return db;
    },
    "plugin:sql|execute": ({ db, query, values }: { db: string; query: string; values: JsonValue[] }) => {
      const result = runStatement(connection(db), query, values ?? [], "run") as {
        changes: number | bigint;
        lastInsertRowid: number | bigint;
      };
      return [Number(result.changes), Number(result.lastInsertRowid)];
    },
    "plugin:sql|select": ({ db, query, values }: { db: string; query: string; values: JsonValue[] }) => {
      const rows = runStatement(connection(db), query, values ?? [], "all") as Record<string, unknown>[];
      return rows.map((row) => {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) out[k] = decodeValue(v);
        return out;
      });
    },
    "plugin:sql|close": ({ db }: { db?: string }) => {
      const names = db ? [db] : [...connections.keys()];
      for (const name of names) {
        connections.get(name)?.close();
        connections.delete(name);
      }
      return true;
    },
    "plugin:fs|exists": ({ path, options }: { path: string; options?: { baseDir?: number } }) =>
      existsSync(fsPath(path, options)),
    "plugin:fs|read_file": ({ path, options }: { path: string; options?: { baseDir?: number } }) => {
      const bytes = readFileSync(fsPath(path, options));
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
    "plugin:fs|mkdir": ({ path, options }: { path: string; options?: { baseDir?: number; recursive?: boolean } }) => {
      mkdirSync(fsPath(path, options), { recursive: options?.recursive ?? false });
      return null;
    },
    "plugin:fs|write_file": (data: Uint8Array, ipcOptions?: { headers?: Record<string, string> }) => {
      const headers = ipcOptions?.headers ?? {};
      const path = decodeURIComponent(headers.path ?? "");
      const options = headers.options ? JSON.parse(headers.options) : undefined;
      writeFileSync(fsPath(path, options), data);
      return null;
    },
  };

  async function invoke(cmd: string, args?: unknown, ipcOptions?: unknown): Promise<unknown> {
    commands.push(cmd);
    const handler = handlers[cmd];
    if (!handler) throw new Error(`fakeTauriBackend: unhandled IPC command ${cmd}`);
    // Binary payloads (write_file) are sent raw; everything else is JSON.
    const payload = args instanceof Uint8Array ? args : throughIpc(args);
    const result = handler(payload, ipcOptions);
    return result instanceof ArrayBuffer ? result : throughIpc(result);
  }

  const g = globalThis as unknown as { window?: Record<string, any> };
  const createdWindow = g.window === undefined;
  if (createdWindow) g.window = {};
  const previous = g.window!.__TAURI_INTERNALS__;
  g.window!.__TAURI_INTERNALS__ = { ...(previous ?? {}), invoke };

  return {
    commands,
    openedDatabases,
    closeAll() {
      for (const conn of connections.values()) conn.close();
      connections.clear();
    },
    uninstall() {
      for (const conn of connections.values()) conn.close();
      connections.clear();
      if (createdWindow) delete g.window;
      else g.window!.__TAURI_INTERNALS__ = previous;
    },
  };
}
