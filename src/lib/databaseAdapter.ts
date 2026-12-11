/**
 * Database adapter abstraction for SQLite and PostgreSQL backends.
 *
 * Repositories call query() and execute() from database.ts, which delegate
 * to the active adapter. The adapter handles SQL dialect differences so
 * repositories don't need to change.
 */

/** Canonical database filename — single source of truth to prevent drift (fixes D6.3). */
export const DB_FILENAME = "embroidery_shop.db";

export type DbBackend = "sqlite" | "postgres";

export interface DbQueryResult<T> {
  rows: T[];
}

export interface DbExecResult {
  rowsAffected: number;
  lastInsertId: number;
}

export interface DatabaseAdapter {
  backend: DbBackend;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<DbExecResult>;
  runMigrations(): Promise<void>;
}

/**
 * Translates SQLite-ism SQL into PostgreSQL-compatible SQL.
 * Called by the PostgreSQL adapter before executing queries.
 */
export function translateSqlToPostgres(sql: string): string {
  let out = sql;

  // SQLite scalar MAX(a, b) → PostgreSQL GREATEST(a, b)
  // SQLite allows MAX() as a scalar function with 2+ args; PostgreSQL only has aggregate MAX().
  // Must run FIRST before other translations to avoid nested-paren complexity.
  // Replaces any MAX() call containing a comma at depth-0 (i.e., 2+ args = scalar, not aggregate).
  out = out.replace(/\bMAX\(/g, (match, offset) => {
    let depth = 1;
    let hasComma = false;
    for (let i = offset + match.length; i < out.length && depth > 0; i++) {
      if (out[i] === "(") depth++;
      else if (out[i] === ")") depth--;
      else if (out[i] === "," && depth === 1) hasComma = true;
    }
    return hasComma ? "GREATEST(" : "MAX(";
  });

  // datetime('now', '-N minutes') → CURRENT_TIMESTAMP - INTERVAL 'N minutes'
  // datetime('now', '+N minutes') → CURRENT_TIMESTAMP + INTERVAL 'N minutes'
  // Must run before the plain datetime('now') replacement
  out = out.replace(
    /datetime\('now',\s*'([+-])'\s*\|\|\s*(\$\d+)\s*\|\|\s*'\s*(minutes|hours|days|seconds)\s*'\)/gi,
    (_match, sign, param, unit) => {
      const op = sign === "-" ? "-" : "+";
      return `CURRENT_TIMESTAMP ${op} (${param} || ' ${unit}')::INTERVAL`;
    }
  );

  // datetime('now', '-30 minutes') etc. (literal values, not parameter-concatenated)
  out = out.replace(
    /datetime\('now',\s*'([^']+)'\)/gi,
    (_match, modifier: string) => {
      // Parse modifier like '-30 minutes', '+1 hours', etc.
      const trimmed = modifier.trim();
      if (trimmed.startsWith("-")) {
        return `CURRENT_TIMESTAMP - INTERVAL '${trimmed.slice(1).trim()}'`;
      } else if (trimmed.startsWith("+")) {
        return `CURRENT_TIMESTAMP + INTERVAL '${trimmed.slice(1).trim()}'`;
      }
      return `CURRENT_TIMESTAMP + INTERVAL '${trimmed}'`;
    }
  );

  // datetime('now') → CURRENT_TIMESTAMP
  out = out.replace(/datetime\('now'\)/gi, "CURRENT_TIMESTAMP");

  // date('now') → CURRENT_DATE
  out = out.replace(/date\('now'\)/gi, "CURRENT_DATE");

  // INSERT OR IGNORE → INSERT ... ON CONFLICT DO NOTHING
  out = out.replace(/INSERT\s+OR\s+IGNORE\s+INTO/gi, "INSERT INTO");
  // Append ON CONFLICT DO NOTHING if this was an INSERT OR IGNORE
  if (/INSERT\s+OR\s+IGNORE/i.test(sql)) {
    // Find the end of the VALUES clause and append ON CONFLICT DO NOTHING
    out = out.replace(/(\)\s*)$/, "$1 ON CONFLICT DO NOTHING");
  }

  // INSERT OR REPLACE → handled via ON CONFLICT ... DO UPDATE (rare in our codebase)
  // Skip for now — not used in repositories

  // INTEGER PRIMARY KEY AUTOINCREMENT → SERIAL PRIMARY KEY
  out = out.replace(
    /(\w+)\s+INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/gi,
    "$1 SERIAL PRIMARY KEY"
  );

  // SQLite boolean columns: INTEGER NOT NULL DEFAULT 0 → for known boolean columns
  // PostgreSQL handles INTEGER fine, no translation needed

  // julianday('now') - julianday(col) → EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - col::timestamp)) / 86400.0
  // julianday(col1) - julianday(col2) → EXTRACT(EPOCH FROM (col1::timestamp - col2::timestamp)) / 86400.0
  // julianday('now') alone → EXTRACT(EPOCH FROM CURRENT_TIMESTAMP) / 86400.0
  // Handle difference pattern first (most common): julianday(A) - julianday(B)
  out = out.replace(
    /julianday\(([^)]+)\)\s*-\s*julianday\(([^)]+)\)/gi,
    (_match, a: string, b: string) => {
      const mapArg = (arg: string) => arg.trim() === "'now'" ? "CURRENT_TIMESTAMP" : `${arg.trim()}::timestamp`;
      return `(EXTRACT(EPOCH FROM (${mapArg(a)} - ${mapArg(b)})) / 86400.0)`;
    }
  );
  // Handle comparison pattern: julianday(A) < julianday(B)
  out = out.replace(
    /julianday\(([^)]+)\)\s*(<|>|<=|>=|=)\s*julianday\(([^)]+)\)/gi,
    (_match, a: string, op: string, b: string) => {
      const mapArg = (arg: string) => arg.trim() === "'now'" ? "CURRENT_TIMESTAMP" : `${arg.trim()}::timestamp`;
      return `${mapArg(a)} ${op} ${mapArg(b)}`;
    }
  );
  // Handle standalone julianday(x) that wasn't caught above
  out = out.replace(
    /julianday\(([^)]+)\)/gi,
    (_match, arg: string) => {
      if (arg.trim() === "'now'") return "(EXTRACT(EPOCH FROM CURRENT_TIMESTAMP) / 86400.0)";
      return `(EXTRACT(EPOCH FROM ${arg.trim()}::timestamp) / 86400.0)`;
    }
  );

  // NULLS FIRST / NULLS LAST — PostgreSQL supports these natively, no translation needed.
  // SQLite silently ignores them. Keeping them in the SQL is correct for PostgreSQL.
  // No action required — the defect was that the translator might strip them; it does not.

  // PRAGMA statements → no-op (handled at adapter level, not here)

  return out;
}

/**
 * Connection configuration for multi-workstation mode.
 */
export interface DbConnectionConfig {
  backend: DbBackend;
  // SQLite
  sqlitePath?: string;
  // PostgreSQL
  pgHost?: string;
  pgPort?: number;
  pgDatabase?: string;
  pgUser?: string;
  pgPassword?: string;
}

export function buildPostgresUrl(config: DbConnectionConfig): string {
  const { pgHost = "localhost", pgPort = 5432, pgDatabase = "aimbroidery", pgUser = "aimbroidery", pgPassword = "" } = config;
  return `postgres://${pgUser}:${pgPassword}@${pgHost}:${pgPort}/${pgDatabase}`;
}

export function getDefaultConfig(): DbConnectionConfig {
  return {
    backend: "sqlite",
    sqlitePath: `sqlite:${DB_FILENAME}`,
  };
}
