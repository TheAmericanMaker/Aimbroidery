/**
 * Builds the SQLite upgrade fixtures from released app code.
 *
 *   pnpm fixtures:upgrade         regenerate test-data/upgrade/sqlite-<tag>.sql
 *   pnpm fixtures:upgrade:check   regenerate in memory and fail if the committed
 *                                 fixtures differ (ciphertext is compared after
 *                                 decryption; IVs are random)
 *
 * For each tag, `git archive` extracts that release's `src/` into the
 * gitignored `.upgrade-fixture-cache/<tag>/`, and the release's own modules
 * are imported from there: its `initDatabase()` migrations build the schema,
 * its boot steps run (AI settings migration, credential vault init), and
 * `populateSyntheticShop` writes synthetic rows, settings and credentials
 * through its repositories, credential vault and integration registry. The
 * resulting database is dumped as deterministic SQL text.
 *
 * Needs the release tags locally (`git fetch --tags`). Uses no real shop data,
 * no real app-data directories and no real keys: the Tauri backend is the fake
 * one in fakeTauriBackend.ts, rooted in a temporary directory.
 */
import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { installFakeTauriBackend, type FakeTauriBackend } from "./fakeTauriBackend";
import { dumpDatabase, listTables } from "./sqliteDump";
import {
  FIXTURE_CLOCK,
  SYNTHETIC_VAULT_CREDENTIALS,
  SYNTHETIC_VAULT_KEY,
  populateSyntheticShop,
} from "./syntheticShop";
import { FIXTURE_DIR, decryptSynthetic, fixturePath } from "./fixtureFiles";

const REPO_ROOT = resolve(__dirname, "../..");
const CACHE_DIR = join(REPO_ROOT, ".upgrade-fixture-cache");
const TAGS = (process.env.UPGRADE_FIXTURE_TAGS ?? "v1.1.2,v1.1.3").split(",").map((t) => t.trim()).filter(Boolean);
const CHECK = import.meta.env.MODE === "check";
const PROVENANCE_FILES = [
  "src/lib/database.ts",
  "src/lib/localEncryption.ts",
  "src/lib/credentialVault.ts",
  "src/lib/repositories/settingsRepository.ts",
  "src/lib/integrations/registry.ts",
];

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
}

function extractTag(tag: string): string {
  try {
    git("rev-parse", "--verify", "--quiet", `${tag}^{commit}`);
  } catch {
    throw new Error(`Tag ${tag} is not available locally. Run \`git fetch --tags\` first.`);
  }
  const dir = join(CACHE_DIR, tag);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tarFile = join(CACHE_DIR, `${tag}.tar`);
  git("archive", "--format=tar", "-o", tarFile, tag, "src");
  execFileSync("tar", ["-x", "-f", tarFile, "-C", dir]);
  rmSync(tarFile);
  return dir;
}

function utcNow(): string {
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

/** Replace timestamps stamped by datetime('now') during generation with FIXTURE_CLOCK. */
function freezeGeneratedTimestamps(file: string, since: string): void {
  const db = new DatabaseSync(file);
  try {
    for (const table of listTables(db)) {
      const cols = db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[];
      for (const { name } of cols) {
        db.prepare(
          `UPDATE "${table}" SET "${name}" = ? WHERE typeof("${name}") = 'text' AND "${name}" GLOB ` +
            `'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND "${name}" >= ?`,
        ).run(FIXTURE_CLOCK, since);
      }
    }
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    db.close();
  }
}

/** Make two dumps comparable: drop comment lines, decrypt `enc:v1:` values. */
async function normalizeForCheck(sql: string): Promise<string[]> {
  const lines = sql.split("\n").filter((l) => !l.startsWith("-- "));
  const out: string[] = [];
  for (const line of lines) {
    let normalized = line;
    for (const match of line.match(/'enc:v1:[A-Za-z0-9+/=]+'/g) ?? []) {
      const plain = await decryptSynthetic(match.slice(1, -1));
      normalized = normalized.replace(match, `'<decrypted:${plain}>'`);
    }
    out.push(normalized);
  }
  return out;
}

describe("SQLite upgrade fixtures (generated from release tags)", () => {
  let backend: FakeTauriBackend | null = null;
  let tempRoot: string | null = null;

  afterEach(() => {
    backend?.uninstall();
    backend = null;
    if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
    tempRoot = null;
  });

  for (const tag of TAGS) {
    it(`${CHECK ? "verifies" : "generates"} the ${tag} fixture`, async () => {
      const srcRoot = extractTag(tag);
      tempRoot = mkdtempSync(join(tmpdir(), `aimb-fixture-${tag}-`));
      const dirs = { appConfigDir: join(tempRoot, "config"), appDataDir: join(tempRoot, "data") };
      mkdirSync(join(dirs.appDataDir, "vault"), { recursive: true });
      writeFileSync(join(dirs.appDataDir, "vault", "vault.key"), SYNTHETIC_VAULT_KEY);
      backend = installFakeTauriBackend(dirs);

      const since = utcNow();
      const lib = join(srcRoot, "src", "lib");
      const database = await import(/* @vite-ignore */ join(lib, "database.ts"));
      const providerSettings = await import(/* @vite-ignore */ join(lib, "ai", "providerSettings.ts"));
      const { credentialVault } = await import(/* @vite-ignore */ join(lib, "credentialVault.ts"));
      const { settingsRepo } = await import(/* @vite-ignore */ join(lib, "repositories", "index.ts"));
      const registry = await import(/* @vite-ignore */ join(lib, "integrations", "registry.ts"));
      const { webSearchIntegration } = await import(
        /* @vite-ignore */ join(lib, "integrations", "definitions", "webSearch.ts")
      );

      // Same boot order as that release's App.tsx.
      await database.initDatabase();
      await providerSettings.migrateLegacyAIProviderSettings();
      await credentialVault.init();

      await populateSyntheticShop({
        execute: database.execute,
        settingsRepo,
        credentialVault,
        registerIntegration: registry.registerIntegration,
        saveIntegrationConfig: registry.saveIntegrationConfig,
        webSearchIntegration,
      });

      // Sanity: the release itself can read back what it stored.
      for (const [key, value] of Object.entries(SYNTHETIC_VAULT_CREDENTIALS)) {
        expect(await credentialVault.get(key)).toBe(value);
      }
      await database.closeDatabase();
      backend.closeAll();

      const file = backend.openedDatabases.get("sqlite:embroidery_shop.db");
      expect(file).toBe(join(dirs.appConfigDir, "embroidery_shop.db"));
      freezeGeneratedTimestamps(file!, since);

      const header = [
        `Aimbroidery SQLite upgrade fixture: SYNTHETIC DATA ONLY (no real shop data).`,
        `Built by tools/upgrade-fixtures/generate.fixture.ts from the app code at tag ${tag}.`,
        `Regenerate: pnpm fixtures:upgrade | Verify: pnpm fixtures:upgrade:check`,
        `tag ${tag} commit ${git("rev-parse", `${tag}^{commit}`)}`,
        ...PROVENANCE_FILES.map((p) => `blob ${git("rev-parse", `${tag}:${p}`)} ${p}`),
        `enc:v1 values are AES-256-GCM under SYNTHETIC_VAULT_KEY (tools/upgrade-fixtures/syntheticShop.ts).`,
      ];
      const conn = new DatabaseSync(file!);
      const dump = dumpDatabase(conn, header);
      conn.close();

      const target = fixturePath(tag);
      if (CHECK) {
        const committed = readFileSync(target, "utf8");
        expect(committed.split("\n").filter((l) => l.startsWith("-- ")))
          .toEqual(dump.split("\n").filter((l) => l.startsWith("-- ")));
        expect(await normalizeForCheck(committed)).toEqual(await normalizeForCheck(dump));
      } else {
        mkdirSync(FIXTURE_DIR, { recursive: true });
        writeFileSync(target, dump);
      }
    });
  }
});
