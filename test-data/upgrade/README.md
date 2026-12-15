# SQLite upgrade fixtures

**Synthetic data only.** Every row, setting and credential in these files is
invented (see `tools/upgrade-fixtures/syntheticShop.ts`). Never add real shop
data here; if you need to test against a real database, keep the copy outside
the repository and delete it afterwards.

| File | Built from |
|------|------------|
| `sqlite-v1.1.2.sql` | app code at tag `v1.1.2` (`web_search_api_key` stored in plaintext, as that release did) |
| `sqlite-v1.1.3.sql` | app code at tag `v1.1.3` (all vault credentials encrypted) |

## How they are made

`pnpm fixtures:upgrade` extracts each tag's `src/` with `git archive` into the
gitignored `.upgrade-fixture-cache/`, imports that release's own modules, runs
its startup path (`initDatabase()` migrations, AI settings migration,
`credentialVault.init()`), and writes the synthetic shop through its
repositories, credential vault and integration registry. The database is then
dumped as deterministic SQL text that keeps every `sqlite_master` statement
byte-for-byte, every value's storage class, `sqlite_sequence`, and the FTS5
`search_index` shadow tables. Each file's header records the tag commit and
the blob hashes of the source files that shaped it.

Credentials are AES-256-GCM (`enc:v1:`) under a fixed, self-describing test
key (`tools/upgrade-fixtures/syntheticVaultKey.mjs`), never a real vault key.

`pnpm fixtures:upgrade:check` regenerates in memory and fails if a committed
fixture no longer matches its tag (ciphertexts are compared after decryption,
because the IVs are random). Both commands need the tags locally
(`git fetch --tags`).

## What the test checks

`src/lib/sqliteUpgrade.test.ts` (part of `pnpm test`) loads each fixture into a
real SQLite file at the default database location and runs this build's
startup path through the real `@tauri-apps/plugin-sql` and `@tauri-apps/plugin-fs`
JavaScript packages; only the Rust side of those plugins is replaced, by
`tools/upgrade-fixtures/fakeTauriBackend.ts` on `node:sqlite`. It then checks:

- every pre-existing table, column, row and value survives, compared with
  SQLite `quote()` so the storage class must match too; the only allowed
  rewrites are listed per fixture (`expectedChanges`), and must be a plaintext
  credential replaced by an encrypted copy of the same value;
- the repositories read the customers, quotes/orders, invoices, designs,
  thread and supply inventory, users (bcrypt login) and settings, and the FTS5
  index still matches;
- every stored credential decrypts through `credentialVault.get`, and
  independently with Web Crypto under the synthetic key;
- `PRAGMA integrity_check`, `foreign_key_check`, WAL mode, a second launch
  changes nothing, and a wrong vault key does not decrypt (negative control).

When a release adds a data migration (for example moving `db_pg_password`
into the vault), the test fails until `expectedChanges` and the credential
assertions are updated deliberately.

## Limits

- The Rust side is simulated: `node:sqlite` (Node's bundled SQLite) with one
  connection stands in for tauri-plugin-sql 2.7 / sqlx 0.9 and its pool, and the
  app's bundled libsqlite3-sys build. The fake mirrors the plugin's path
  resolution, JSON argument boundary, `$N` binding, f64 number binding and
  storage-class decoding, but it is not the plugin.
- PostgreSQL is not covered.
- For an end-to-end smoke test of a real build (real sqlx, plugin and
  webview) against a synthetic shop, on Linux:

  ```sh
  node tools/upgrade-fixtures/materialize.mjs v1.1.2 /tmp/aimb-smoke
  XDG_CONFIG_HOME=/tmp/aimb-smoke/config XDG_DATA_HOME=/tmp/aimb-smoke/data ./Aimbroidery.AppImage
  ```

  Log in as `owner` / `synthetic-owner-password`. After a v1.1.2 shop has
  launched once, its `web_search_api_key` setting should read `enc:v1:…`,
  which shows the real credential vault ran with the synthetic key.
