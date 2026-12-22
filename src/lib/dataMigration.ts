/**
 * SQLite → PostgreSQL data migration tool.
 *
 * Reads all data from the current SQLite database and inserts it into
 * a PostgreSQL database. Used when shops upgrade from single-user to
 * multi-workstation mode.
 */

import Database from "@tauri-apps/plugin-sql";
import { requireSettledRestore } from "./restoreGuard";
import { buildPostgresUrl, type DbConnectionConfig } from "./databaseAdapter";

/** Tables in dependency order (parents before children) */
const MIGRATION_TABLES = [
  "customers",
  "designs",
  "design_versions",
  "design_files",
  "thread_profiles",
  "thread_colors",
  "thread_spools",
  "orders",
  "order_line_items",
  "sew_outs",
  "design_approvals",
  "invoices",
  "invoice_line_items",
  "images",
  "pricing_templates",
  "status_changes",
  "email_templates",
  "settings",
  "users",
  "ai_conversations",
  "ai_messages",
] as const;

export interface MigrationProgress {
  table: string;
  rowCount: number;
  done: boolean;
  error?: string;
}

export type MigrationCallback = (progress: MigrationProgress) => void;

/**
 * Migrate all data from the current SQLite database to a PostgreSQL database.
 * The PostgreSQL database must already have the schema created (via runMigrations).
 */
export async function migrateToPostgres(
  pgConfig: DbConnectionConfig,
  onProgress?: MigrationCallback,
): Promise<{ success: boolean; tablesmigrated: number; totalRows: number; errors: string[] }> {
  requireSettledRestore();
  const sqliteDb = await Database.load("sqlite:embroidery_shop.db");
  const pgUrl = buildPostgresUrl(pgConfig);
  const pgDb = await Database.load(pgUrl);

  let tablesOk = 0;
  let totalRows = 0;
  const errors: string[] = [];

  for (const table of MIGRATION_TABLES) {
    try {
      // Read all rows from SQLite
      const rows = await sqliteDb.select<Record<string, unknown>[]>(`SELECT * FROM ${table}`);

      if (rows.length === 0) {
        onProgress?.({ table, rowCount: 0, done: true });
        tablesOk++;
        continue;
      }

      // Get column names from the first row
      const columns = Object.keys(rows[0]);

      // Wrap the whole table's inserts in a transaction so a mid-table failure
      // (e.g. a constraint violation on row N) leaves NO partial rows for this
      // table instead of a half-migrated table with no rollback.
      //
      // This relies on tauri-plugin-sql routing these sequential, awaited calls
      // to a single pooled connection: the sqlx pool is created with the default
      // min_connections = 0, and nothing else queries this freshly-loaded pgDb
      // during migration, so the lazily-opened connection is reused for every
      // call — BEGIN / COMMIT / ROLLBACK therefore apply to the same connection.
      // Keeping the transaction per-table (not one giant transaction) also keeps
      // each transaction window short and lets us report per-table progress.
      await pgDb.execute("BEGIN");
      try {
        for (const row of rows) {
          const values = columns.map((col) => row[col]);
          const placeholders = columns.map((_, i) => `$${i + 1}`).join(", ");
          const colNames = columns.join(", ");

          await pgDb.execute(
            `INSERT INTO ${table} (${colNames}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
            values,
          );
        }
        await pgDb.execute("COMMIT");
      } catch (insertErr) {
        // Discard every row inserted for this table so it is all-or-nothing.
        await pgDb.execute("ROLLBACK").catch(() => {});
        throw insertErr;
      }

      // Reset the serial sequence to avoid ID conflicts on new inserts.
      // Best-effort housekeeping, run after COMMIT and outside the transaction:
      // it must not be able to abort the committed data, and some tables have no
      // serial sequence.
      if (table !== "settings") {
        try {
          await pgDb.execute(
            `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1))`,
          );
        } catch {
          // Some tables may not have serial sequences
        }
      }

      totalRows += rows.length;
      tablesOk++;
      onProgress?.({ table, rowCount: rows.length, done: true });
    } catch (err: unknown) {
      const msg = `${table}: ${err instanceof Error ? err.message : String(err)}`;
      errors.push(msg);
      onProgress?.({ table, rowCount: 0, done: true, error: msg });
    }
  }

  await sqliteDb.close();
  await pgDb.close();

  return { success: errors.length === 0, tablesmigrated: tablesOk, totalRows, errors };
}

/**
 * Test a PostgreSQL connection without migrating data.
 */
export async function testPostgresConnection(config: DbConnectionConfig): Promise<{ ok: boolean; error?: string }> {
  try {
    const url = buildPostgresUrl(config);
    const db = await Database.load(url);
    await db.select<unknown[]>("SELECT 1 as test");
    await db.close();
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
