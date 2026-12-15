/**
 * Upgrade-safety regression: an existing shop's SQLite database, written by a
 * released version of the app, must survive opening with this build.
 *
 * Fixtures (test-data/upgrade/sqlite-<tag>.sql) are synthetic shops generated
 * by tools/upgrade-fixtures from the released code at each git tag: that
 * release's migrations built the schema and its repositories, credential
 * vault and integration registry wrote the rows. See test-data/upgrade/README.md.
 *
 * Each test loads a fixture into a real SQLite file at the default database
 * location, then runs this build's real startup path — initDatabase()
 * (production migrations), the AI settings migration and credentialVault.init()
 * — through the real @tauri-apps/plugin-sql / plugin-fs JavaScript packages,
 * with only the Rust side of those plugins replaced (fakeTauriBackend.ts). It
 * then checks that every pre-existing table, row and value is intact, that the
 * app's repositories read the business data, and that every stored credential
 * decrypts with Web Crypto under the fixture's synthetic vault key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { installFakeTauriBackend, type FakeTauriBackend } from "../../tools/upgrade-fixtures/fakeTauriBackend";
import { loadDump } from "../../tools/upgrade-fixtures/sqliteDump";
import { compareSnapshots, snapshotDatabase, type CellChange } from "../../tools/upgrade-fixtures/snapshot";
import { decryptSynthetic, fixturePath } from "../../tools/upgrade-fixtures/fixtureFiles";
import {
  ALL_SYNTHETIC_CREDENTIALS,
  SYNTHETIC_OWNER_PASSWORD,
  SYNTHETIC_ROWS,
  SYNTHETIC_SEARCH_ROWID,
  SYNTHETIC_SEARCH_TERM,
  SYNTHETIC_SETTINGS,
  SYNTHETIC_VAULT_KEY,
} from "../../tools/upgrade-fixtures/syntheticShop";

interface FixtureCase {
  tag: string;
  /**
   * Existing values this build is *expected* to rewrite on first launch, as
   * "table[label].column". Anything else that changes fails the test. Update
   * this list deliberately when a release adds a data migration.
   */
  expectedChanges: string[];
}

const FIXTURES: FixtureCase[] = [
  // v1.1.2 stored web_search_api_key in plaintext; v1.1.3+ encrypts it at startup.
  { tag: "v1.1.2", expectedChanges: ["settings[web_search_api_key].value", "settings[db_pg_password].value"] },
  { tag: "v1.1.3", expectedChanges: ["settings[db_pg_password].value"] },
];

const DB_URL = "sqlite:embroidery_shop.db";

let tempRoot: string;
let backend: FakeTauriBackend | null = null;

function describeChange(c: CellChange): string {
  return `${c.table}[${c.label}].${c.column}`;
}

/** Load a fixture into a temporary app config dir and write a vault key into the app data dir. */
function prepareShop(tag: string, vaultKey: Uint8Array = SYNTHETIC_VAULT_KEY) {
  const dirs = { appConfigDir: join(tempRoot, "config"), appDataDir: join(tempRoot, "data") };
  mkdirSync(dirs.appConfigDir, { recursive: true });
  mkdirSync(join(dirs.appDataDir, "vault"), { recursive: true });
  writeFileSync(join(dirs.appDataDir, "vault", "vault.key"), vaultKey);
  const dbFile = join(dirs.appConfigDir, "embroidery_shop.db");
  loadDump(dbFile, readFileSync(fixturePath(tag), "utf8"));
  return { dirs, dbFile };
}

/** This build's startup sequence (App.tsx boot steps 1, 1.25 and 1.5). */
async function bootCurrentApp() {
  const database = await import("./database");
  const { migrateLegacyAIProviderSettings } = await import("./ai/providerSettings");
  const { credentialVault } = await import("./credentialVault");
  await database.initDatabase();
  await migrateLegacyAIProviderSettings();
  await credentialVault.init();
  return { database, credentialVault };
}

beforeEach(() => {
  vi.resetModules(); // fresh database singleton and vault key cache per test
  tempRoot = mkdtempSync(join(tmpdir(), "aimb-upgrade-test-"));
});

afterEach(() => {
  backend?.uninstall();
  backend = null;
  rmSync(tempRoot, { recursive: true, force: true });
});

describe.each(FIXTURES)("SQLite upgrade from $tag", ({ tag, expectedChanges }) => {
  it("fixture is synthetic and generated from the tagged release", () => {
    const header = readFileSync(fixturePath(tag), "utf8").split("\n").filter((l) => l.startsWith("-- "));
    expect(header[0]).toContain("SYNTHETIC DATA ONLY");
    expect(header.join("\n")).toContain(`from the app code at tag ${tag}`);
    expect(header.join("\n")).toMatch(new RegExp(`tag ${tag.replace(/\./g, "\\.")} commit [0-9a-f]{40}`));
  });

  it("keeps every table, row and value, and the app reads the shop's data", async () => {
    const { dirs, dbFile } = prepareShop(tag);
    const before = snapshotDatabase(dbFile);

    backend = installFakeTauriBackend(dirs);
    const { database, credentialVault } = await bootCurrentApp();

    // The production default path was used, not a test-only database.
    expect(backend.openedDatabases.get(DB_URL)).toBe(dbFile);

    // --- Business data through this build's repositories --------------------
    const repos = await import("./repositories");
    const { verifyPassword } = await import("./auth");

    const customers = await repos.customerRepo.getAll();
    expect(customers.map((c) => c.name).sort()).toEqual(
      ["O'Malley's Café — \"Est. 1999\"", "Riverside Little League (synthetic)"].sort(),
    );
    const riverside = customers.find((c) => c.id === 1)!;
    expect(riverside).toMatchObject({ order_count: 2, design_count: 1 });

    const orders = await repos.orderRepo.getAll();
    expect(orders.map((o) => [o.order_number, o.status]).sort()).toEqual([
      ["ORD-2026-0002", "in_production"],
      ["ORD-2026-0003", "delivered"],
      ["Q-2026-0001", "quote"],
    ]);

    const invoices = await repos.invoiceRepo.getAll();
    expect(invoices).toHaveLength(2);
    expect(await repos.invoiceRepo.outstandingTotal()).toBeCloseTo(311.75, 2);
    const paid = await repos.invoiceRepo.getById(1);
    expect(paid).toMatchObject({ invoice_number: "INV-2026-0001", status: "paid", total: 99.23, card_fee_amount: 2.7 });
    expect((await repos.invoiceRepo.getLineItems(2)).map((l) => l.amount)).toEqual([300]);

    const designs = await repos.designRepo.getAll();
    expect(designs.map((d) => d.name).sort()).toEqual(["Café Applique Cup", "Riverside Eagle Logo"]);

    const spools = await repos.threadSpoolRepo.getAll();
    expect(spools.map((s) => [s.color_code, s.quantity_on_hand])).toEqual([["1924", 0], ["1966", 6]]);
    const supplies = await repos.supplyRepo.getAll();
    expect(supplies.map((s) => [s.name, s.quantity_on_hand])).toEqual([["Polo shirt", 24], ["Cutaway 2.5oz", 3.5]]);

    const owner = await repos.userRepo.getByUsername("owner");
    expect(owner?.role).toBe("owner");
    expect(await verifyPassword(SYNTHETIC_OWNER_PASSWORD, owner!.password_hash)).toBe(true);

    for (const [key, value] of Object.entries(SYNTHETIC_SETTINGS)) {
      expect(await repos.settingsRepo.get(key)).toBe(value);
    }

    const hits = await database.query<{ rowid: number }>(
      "SELECT rowid FROM search_index WHERE search_index MATCH $1",
      [SYNTHETIC_SEARCH_TERM],
    );
    expect(hits.map((h) => h.rowid)).toEqual([SYNTHETIC_SEARCH_ROWID]);

    // --- Credentials ----------------------------------------------------------
    for (const [key, value] of Object.entries(ALL_SYNTHETIC_CREDENTIALS)) {
      expect(await credentialVault.get(key), key).toBe(value);
    }
    const raw = await repos.settingsRepo.getMultiple(Object.keys(ALL_SYNTHETIC_CREDENTIALS));
    for (const key of Object.keys(ALL_SYNTHETIC_CREDENTIALS)) {
      if (!credentialVault.VAULT_ELIGIBLE_KEYS.has(key) && !credentialVault.LOCAL_ONLY_KEYS.has(key)) continue;
      // Encrypted at rest, and decryptable with plain Web Crypto under the synthetic key.
      expect(raw[key], key).toMatch(/^enc:v1:/);
      expect(raw[key]).not.toContain(ALL_SYNTHETIC_CREDENTIALS[key]);
      expect(await decryptSynthetic(raw[key]), key).toBe(ALL_SYNTHETIC_CREDENTIALS[key]);
    }

    await database.closeDatabase();
    backend.closeAll();

    // --- Nothing lost or altered ---------------------------------------------
    const after = snapshotDatabase(dbFile);
    const cmp = compareSnapshots(before, after);
    expect(cmp.missing).toEqual([]);
    expect(cmp.changed.map(describeChange).sort()).toEqual([...expectedChanges].sort());
    for (const change of cmp.changed) {
      // Only allowed rewrite today: plaintext credential -> encrypted copy of the same value.
      expect(change.after).toMatch(/^'enc:v1:/);
      expect(await decryptSynthetic(change.after.slice(1, -1))).toBe(change.before.slice(1, -1));
    }
    for (const [table, snap] of before) {
      expect(after.get(table)!.rows.size, table).toBeGreaterThanOrEqual(snap.rows.size);
    }
    // Every synthetic business table was populated and checked.
    const populated = new Set(SYNTHETIC_ROWS.map(([table]) => table));
    for (const table of populated) expect(before.get(table)?.rows.size ?? 0, table).toBeGreaterThan(0);
    expect(cmp.rowsCompared).toBeGreaterThan(SYNTHETIC_ROWS.length);

    const check = new DatabaseSync(dbFile, { readOnly: true });
    try {
      expect(check.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
      expect(check.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(check.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    } finally {
      check.close();
    }
  });

  it("is idempotent across a second launch", async () => {
    const { dirs, dbFile } = prepareShop(tag);
    backend = installFakeTauriBackend(dirs);
    let app = await bootCurrentApp();
    await app.database.closeDatabase();
    backend.closeAll();
    const afterFirst = snapshotDatabase(dbFile);

    vi.resetModules();
    app = await bootCurrentApp();
    for (const [key, value] of Object.entries(ALL_SYNTHETIC_CREDENTIALS)) {
      expect(await app.credentialVault.get(key), key).toBe(value);
    }
    await app.database.closeDatabase();
    backend.closeAll();

    const cmp = compareSnapshots(afterFirst, snapshotDatabase(dbFile));
    expect(cmp.missing).toEqual([]);
    expect(cmp.changed).toEqual([]);
  });

  it("negative control: a different vault key cannot decrypt the stored credentials", async () => {
    const wrongKey = new TextEncoder().encode("WRONG-KEY-FOR-NEGATIVE-CONTROL!!");
    const { dirs } = prepareShop(tag, wrongKey);
    backend = installFakeTauriBackend(dirs);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { credentialVault } = await bootCurrentApp();
      // Unreadable ciphertext must not be returned to a credential consumer.
      expect(await credentialVault.get("smtp_password")).toBeNull();
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("upgrade snapshot comparison", () => {
  it("detects a lost row and an altered value", () => {
    const { dbFile } = prepareShop("v1.1.3");
    const before = snapshotDatabase(dbFile);
    const db = new DatabaseSync(dbFile);
    db.exec("DELETE FROM job_expenses; UPDATE invoices SET total = 99.24 WHERE id = 1;");
    db.close();
    const cmp = compareSnapshots(before, snapshotDatabase(dbFile));
    expect(cmp.missing).toEqual(["row job_expenses#1"]);
    expect(cmp.changed.map(describeChange)).toEqual(["invoices[1].total"]);
  });
});
