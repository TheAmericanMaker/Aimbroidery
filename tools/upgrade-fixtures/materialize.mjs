#!/usr/bin/env node
// Materialize a synthetic upgrade fixture as an installed-looking Linux shop,
// for smoke-launching a real build (real sqlx / tauri-plugin-sql / webview)
// against it without touching any real app data.
//
//   node tools/upgrade-fixtures/materialize.mjs v1.1.2 /tmp/aimb-smoke
//   XDG_CONFIG_HOME=/tmp/aimb-smoke/config XDG_DATA_HOME=/tmp/aimb-smoke/data <path to built app>
//
// Writes <out>/config/<identifier>/embroidery_shop.db (tauri-plugin-sql uses
// app_config_dir) and <out>/data/<identifier>/vault/vault.key (the credential
// vault uses app_data_dir). Linux XDG layout only. Requires Node >= 22.13.
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SYNTHETIC_VAULT_KEY_TEXT } from "./syntheticVaultKey.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const [tag, outArg] = process.argv.slice(2);
if (!tag || !outArg) {
  console.error("usage: node tools/upgrade-fixtures/materialize.mjs <tag> <empty output dir>");
  process.exit(2);
}

const fixture = join(repo, "test-data", "upgrade", `sqlite-${tag}.sql`);
if (!existsSync(fixture)) {
  console.error(`no fixture for ${tag} at ${fixture}`);
  process.exit(2);
}

const out = resolve(outArg);
const realRoots = [
  process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
  process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"),
].map((p) => resolve(p));
if (realRoots.some((root) => out === root || out.startsWith(`${root}/`) || root.startsWith(`${out}/`))) {
  console.error(`refusing to write near real app data directories (${realRoots.join(", ")})`);
  process.exit(2);
}
if (existsSync(out) && readdirSync(out).length > 0) {
  console.error(`output directory ${out} is not empty`);
  process.exit(2);
}

const { identifier } = JSON.parse(readFileSync(join(repo, "src-tauri", "tauri.conf.json"), "utf8"));
const configDir = join(out, "config", identifier);
const dataDir = join(out, "data", identifier);
mkdirSync(configDir, { recursive: true });
mkdirSync(join(dataDir, "vault"), { recursive: true });

const dbFile = join(configDir, "embroidery_shop.db");
const db = new DatabaseSync(dbFile);
db.exec(readFileSync(fixture, "utf8"));
db.exec("PRAGMA journal_mode=WAL");
db.close();
writeFileSync(join(dataDir, "vault", "vault.key"), new TextEncoder().encode(SYNTHETIC_VAULT_KEY_TEXT), { mode: 0o600 });

console.log(`synthetic ${tag} shop written:\n  ${dbFile}\n  ${join(dataDir, "vault", "vault.key")}`);
console.log(`launch: XDG_CONFIG_HOME=${join(out, "config")} XDG_DATA_HOME=${join(out, "data")} <built app>`);
console.log("owner login: owner / synthetic-owner-password");
