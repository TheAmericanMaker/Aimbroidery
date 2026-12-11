/**
 * Tests for the SQLite -> PostgreSQL migration transaction handling (#167).
 *
 * These use a mocked `@tauri-apps/plugin-sql` so no real database is needed.
 * They assert that each table is migrated inside a BEGIN/COMMIT transaction and
 * that a mid-table insert failure triggers a ROLLBACK (no partial rows) while
 * other tables still commit.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

interface ExecCall {
  sql: string;
  values?: unknown[];
}

// Shared test state, reset in beforeEach.
const pgCalls: ExecCall[] = [];
let sqliteRows: Record<string, Record<string, unknown>[]> = {};
let failInsertForTable: string | null = null;

vi.mock("@tauri-apps/plugin-sql", () => ({
  default: {
    load: vi.fn(async (url: string) => {
      if (url.startsWith("sqlite:")) {
        return {
          select: vi.fn(async (sql: string) => {
            const table = sql.match(/FROM\s+(\w+)/i)?.[1] ?? "";
            return sqliteRows[table] ?? [];
          }),
          close: vi.fn(async () => {}),
        };
      }
      // PostgreSQL side.
      return {
        execute: vi.fn(async (sql: string, values?: unknown[]) => {
          pgCalls.push({ sql, values });
          if (
            failInsertForTable &&
            sql.startsWith("INSERT") &&
            sql.includes(`INTO ${failInsertForTable} `)
          ) {
            throw new Error("simulated insert failure");
          }
          return { rowsAffected: 1, lastInsertId: 0 };
        }),
        select: vi.fn(async () => []),
        close: vi.fn(async () => {}),
      };
    }),
  },
}));

vi.mock("./databaseAdapter", () => ({
  buildPostgresUrl: vi.fn(() => "postgres://mock/db"),
}));

import { migrateToPostgres } from "./dataMigration";

/** Reduce the pg call log to just the transaction-control / insert opcodes. */
function opcodes(): string[] {
  return pgCalls
    .map((c) => {
      if (c.sql.startsWith("BEGIN")) return "BEGIN";
      if (c.sql.startsWith("COMMIT")) return "COMMIT";
      if (c.sql.startsWith("ROLLBACK")) return "ROLLBACK";
      if (c.sql.startsWith("INSERT")) return "INSERT";
      return "OTHER"; // setval, etc.
    })
    .filter((op) => op !== "OTHER");
}

const pgConfig = {
  host: "h",
  port: 5432,
  database: "d",
  user: "u",
  password: "p",
} as never;

beforeEach(() => {
  pgCalls.length = 0;
  sqliteRows = {};
  failInsertForTable = null;
});

describe("migrateToPostgres transactions", () => {
  it("wraps each non-empty table in BEGIN/COMMIT and commits all rows", async () => {
    sqliteRows = {
      customers: [{ id: 1, name: "A" }, { id: 2, name: "B" }],
      designs: [{ id: 1, title: "D" }],
    };

    const result = await migrateToPostgres(pgConfig);

    expect(result.success).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.totalRows).toBe(3);
    // Two customer inserts + one design insert, each table its own transaction.
    expect(opcodes()).toEqual([
      "BEGIN", "INSERT", "INSERT", "COMMIT",
      "BEGIN", "INSERT", "COMMIT",
    ]);
    expect(opcodes()).not.toContain("ROLLBACK");
  });

  it("rolls back a table whose insert fails and still commits the others", async () => {
    sqliteRows = {
      customers: [{ id: 1, name: "A" }],
      designs: [{ id: 1, title: "D" }], // this table's insert will throw
    };
    failInsertForTable = "designs";

    const result = await migrateToPostgres(pgConfig);

    expect(result.success).toBe(false);
    expect(result.errors.some((e) => e.startsWith("designs:"))).toBe(true);
    // customers fully committed; designs began, failed, rolled back (no COMMIT).
    expect(opcodes()).toEqual([
      "BEGIN", "INSERT", "COMMIT",
      "BEGIN", "INSERT", "ROLLBACK",
    ]);
    // Only the committed customers row counts; the rolled-back designs
    // table contributes no rows.
    expect(result.totalRows).toBe(1);
  });

  it("skips empty tables without opening a transaction", async () => {
    sqliteRows = { customers: [] };

    const result = await migrateToPostgres(pgConfig);

    expect(result.success).toBe(true);
    expect(opcodes()).toEqual([]); // no BEGIN/INSERT/COMMIT at all
  });
});
