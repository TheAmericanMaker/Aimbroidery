import { describe, it, expect } from "vitest";
import { translateSqlToPostgres, buildPostgresUrl, getDefaultConfig } from "./databaseAdapter";

describe("translateSqlToPostgres", () => {
  it("translates datetime('now') to CURRENT_TIMESTAMP", () => {
    const sql = "UPDATE users SET last_login = datetime('now') WHERE id = $1";
    expect(translateSqlToPostgres(sql)).toBe(
      "UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1"
    );
  });

  it("translates date('now') to CURRENT_DATE", () => {
    const sql = "SELECT * FROM orders WHERE due_date < date('now')";
    expect(translateSqlToPostgres(sql)).toBe(
      "SELECT * FROM orders WHERE due_date < CURRENT_DATE"
    );
  });

  it("translates INSERT OR IGNORE to ON CONFLICT DO NOTHING", () => {
    const sql = "INSERT OR IGNORE INTO settings (key, value) VALUES ($1, $2)";
    const result = translateSqlToPostgres(sql);
    expect(result).toContain("INSERT INTO settings");
    expect(result).not.toContain("OR IGNORE");
    expect(result).toContain("ON CONFLICT DO NOTHING");
  });

  it("translates AUTOINCREMENT to SERIAL PRIMARY KEY", () => {
    const sql = "CREATE TABLE foo (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)";
    const result = translateSqlToPostgres(sql);
    expect(result).toContain("id SERIAL PRIMARY KEY");
    expect(result).not.toContain("AUTOINCREMENT");
  });

  it("handles multiple datetime replacements", () => {
    const sql = "UPDATE t SET created_at=datetime('now'), updated_at=datetime('now') WHERE id=$1";
    const result = translateSqlToPostgres(sql);
    expect(result).toBe("UPDATE t SET created_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id=$1");
  });

  it("passes through standard SQL unchanged", () => {
    const sql = "SELECT * FROM customers WHERE id = $1";
    expect(translateSqlToPostgres(sql)).toBe(sql);
  });
});

describe("buildPostgresUrl", () => {
  it("builds URL with all params", () => {
    const url = buildPostgresUrl({
      backend: "postgres",
      pgHost: "192.168.1.100",
      pgPort: 5432,
      pgDatabase: "bobbinboss",
      pgUser: "admin",
      pgPassword: "secret",
    });
    expect(url).toBe("postgres://admin:secret@192.168.1.100:5432/bobbinboss");
  });

  it("uses defaults for missing params", () => {
    const url = buildPostgresUrl({ backend: "postgres" });
    expect(url).toBe("postgres://aimbroidery:@localhost:5432/aimbroidery");
  });
});

describe("getDefaultConfig", () => {
  it("returns SQLite config", () => {
    const config = getDefaultConfig();
    expect(config.backend).toBe("sqlite");
    expect(config.sqlitePath).toBe("sqlite:embroidery_shop.db");
  });
});
