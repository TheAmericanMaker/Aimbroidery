/**
 * Table-by-table, row-by-row snapshots of a SQLite file, used to prove that an
 * upgrade kept every existing value. Values are captured with SQLite's
 * `quote()`, so the storage class is compared too (5 vs 5.0 vs '5').
 */
import { DatabaseSync } from "node:sqlite";
import { listTables } from "./sqliteDump";

export interface TableSnapshot {
  columns: string[];
  /** rowid -> column -> quote(value) */
  rows: Map<number, Record<string, string>>;
}

export type DatabaseSnapshot = Map<string, TableSnapshot>;

export interface CellChange {
  table: string;
  rowid: number;
  /** Human-readable row label (settings key, or the rowid). */
  label: string;
  column: string;
  before: string;
  after: string;
}

export interface SnapshotComparison {
  /** Tables, columns or rows that existed before and are gone after. */
  missing: string[];
  /** Existing cells whose value changed. */
  changed: CellChange[];
  /** Number of pre-upgrade cells that were compared. */
  cellsCompared: number;
  rowsCompared: number;
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

export function snapshotDatabase(file: string): DatabaseSnapshot {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const snap: DatabaseSnapshot = new Map();
    for (const table of listTables(db)) {
      const columns = (db.prepare(`PRAGMA table_info(${ident(table)})`).all() as { name: string }[]).map((c) => c.name);
      const select = columns.map((c) => `quote(${ident(c)}) AS ${ident(c)}`).join(", ");
      const rows = new Map<number, Record<string, string>>();
      for (const row of db.prepare(`SELECT rowid AS __rowid, ${select} FROM ${ident(table)}`).all() as Record<string, unknown>[]) {
        const { __rowid, ...values } = row;
        rows.set(Number(__rowid), values as Record<string, string>);
      }
      snap.set(table, { columns, rows });
    }
    return snap;
  } finally {
    db.close();
  }
}

export function compareSnapshots(before: DatabaseSnapshot, after: DatabaseSnapshot): SnapshotComparison {
  const result: SnapshotComparison = { missing: [], changed: [], cellsCompared: 0, rowsCompared: 0 };
  for (const [table, old] of before) {
    const now = after.get(table);
    if (!now) {
      result.missing.push(`table ${table}`);
      continue;
    }
    for (const col of old.columns) {
      if (!now.columns.includes(col)) result.missing.push(`column ${table}.${col}`);
    }
    for (const [rowid, oldRow] of old.rows) {
      const newRow = now.rows.get(rowid);
      if (!newRow) {
        result.missing.push(`row ${table}#${rowid}`);
        continue;
      }
      result.rowsCompared++;
      for (const col of old.columns) {
        if (!(col in newRow)) continue;
        result.cellsCompared++;
        if (newRow[col] !== oldRow[col]) {
          const label = table === "settings" && oldRow.key ? oldRow.key.slice(1, -1) : String(rowid);
          result.changed.push({ table, rowid, label, column: col, before: oldRow[col], after: newRow[col] });
        }
      }
    }
  }
  return result;
}
