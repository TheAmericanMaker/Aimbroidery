/**
 * Deterministic text dump / load for SQLite fixture databases.
 *
 * The dump keeps every `sqlite_master.sql` string byte-for-byte (so ALTER TABLE
 * history is preserved exactly as the old app left it), every row with its
 * storage class (INTEGER vs REAL vs TEXT vs BLOB vs NULL), `sqlite_sequence`,
 * FTS5 virtual tables and their shadow-table contents, indexes, triggers and
 * views. It is a plain-text format so reviewers can see that a committed
 * fixture contains only synthetic data.
 */
import { DatabaseSync } from "node:sqlite";

interface SchemaRow {
  type: string;
  name: string;
  tbl_name: string;
  sql: string | null;
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`cannot dump non-finite REAL ${value}`);
    const text = String(value);
    return /[.eE]/.test(text) ? text : `${text}.0`;
  }
  if (typeof value === "string") {
    if (value.includes("\u0000")) throw new Error("cannot dump TEXT containing NUL");
    return `'${value.replace(/'/g, "''")}'`;
  }
  if (value instanceof Uint8Array) {
    return `X'${Buffer.from(value).toString("hex").toUpperCase()}'`;
  }
  throw new Error(`cannot dump value of type ${typeof value}`);
}

function isShadowTable(name: string, virtualTables: string[]): boolean {
  return virtualTables.some((v) => name.startsWith(`${v}_`));
}

/** Names of ordinary (non-virtual, non-internal) tables, in creation order. */
export function listTables(db: DatabaseSync): string[] {
  const schema = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid").all() as unknown as SchemaRow[];
  const virtualTables = schema
    .filter((r) => r.type === "table" && r.sql?.startsWith("CREATE VIRTUAL TABLE"))
    .map((r) => r.name);
  return schema
    .filter(
      (r) =>
        r.type === "table" &&
        !r.name.startsWith("sqlite_") &&
        !r.sql?.startsWith("CREATE VIRTUAL TABLE") &&
        !isShadowTable(r.name, virtualTables),
    )
    .map((r) => r.name);
}

function dumpRows(db: DatabaseSync, table: string, out: string[]): void {
  const columns = (db.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as { name: string; pk: number }[]);
  const hasRowid = !(db.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(table) as { sql: string }).sql
    .match(/WITHOUT\s+ROWID\s*;?\s*$/i);
  const order = hasRowid
    ? "rowid"
    : columns.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => quoteIdent(c.name)).join(", ") || "1";
  const stmt = db.prepare(`SELECT * FROM ${quoteIdent(table)} ORDER BY ${order}`);
  stmt.setReadBigInts(true);
  stmt.setReturnArrays(true);
  for (const row of stmt.all() as unknown as unknown[][]) {
    out.push(`INSERT INTO ${quoteIdent(table)} VALUES(${row.map(literal).join(",")});`);
  }
}

/** Dump a database to deterministic SQL text. */
export function dumpDatabase(db: DatabaseSync, header: string[] = []): string {
  const schema = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid").all() as unknown as SchemaRow[];
  const virtualTables = schema
    .filter((r) => r.type === "table" && r.sql?.startsWith("CREATE VIRTUAL TABLE"))
    .map((r) => r.name);

  const out: string[] = header.map((line) => `-- ${line}`);
  const userVersion = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  out.push("PRAGMA foreign_keys=OFF;", "BEGIN TRANSACTION;");
  if (userVersion !== 0) out.push(`PRAGMA user_version=${userVersion};`);

  // Tables first, each followed by its rows (same order as `sqlite3 .dump`).
  for (const row of schema) {
    if (row.type !== "table" || row.name === "sqlite_sequence") continue;
    if (row.name.startsWith("sqlite_")) continue;
    if (row.sql?.startsWith("CREATE VIRTUAL TABLE")) {
      out.push(`${row.sql};`);
      continue;
    }
    if (isShadowTable(row.name, virtualTables)) {
      // Created implicitly by CREATE VIRTUAL TABLE; replace their default contents.
      out.push(`DELETE FROM ${quoteIdent(row.name)};`);
      dumpRows(db, row.name, out);
      continue;
    }
    out.push(`${row.sql};`);
    dumpRows(db, row.name, out);
  }

  if (schema.some((r) => r.name === "sqlite_sequence")) {
    out.push("DELETE FROM sqlite_sequence;");
    dumpRows(db, "sqlite_sequence", out);
  }

  for (const row of schema) {
    if (row.type === "table" || row.sql === null) continue; // autoindexes have no SQL
    out.push(`${row.sql};`);
  }

  out.push("COMMIT;");
  return `${out.join("\n")}\n`;
}

/** Load a dump produced by `dumpDatabase` into a new database file. */
export function loadDump(file: string, sql: string): void {
  const db = new DatabaseSync(file);
  try {
    db.exec(sql);
    // An installed shop database is in WAL mode (the app sets it on every start).
    db.exec("PRAGMA journal_mode=WAL");
  } finally {
    db.close();
  }
}
