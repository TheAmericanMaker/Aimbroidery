# Changelog

## [Unreleased]

## [1.1.5] - 2026-12-22

**Before updating, keep a separate private copy of your database and shop files.** Earlier Linux full backups may omit the database or contain a stale copy. After updating, make a fresh full backup and verify a recent order, its artwork and stitch file in a separate test profile. This release includes the changes from the unpublished 1.1.4 build below.

**Testing limits:** A report of missing records after cloud restore on Windows has not yet been verified with these changes on native Windows. Windows and macOS desktop validation is still pending.

### Added
- **Shop records + files** is an opt-in choice for Cloud Backup Now and daily or weekly uploads. Confirm the destination and frequency on this computer to include managed photos, artwork, proofs, sew-out images, earlier stitch versions and the business logo. Existing schedules remain database-only. Each encrypted package has a 128 MiB limit; the app reports missing and external files rather than claiming complete coverage.
- **Upload Recovery** creates a one-time encrypted SQLite and managed-file package without changing a database-only schedule. Review included counts, missing files and external links before replacing the local shop.
- **Temporary Amazon S3 login** uses a named AWS CLI login session directly from the desktop through the AWS SDK. No AWS keys or session tokens need to be pasted into the app. Existing access-key connections remain supported.

### Fixed
- Photo and stitch imports now stop if the file cannot be saved. Importing a new version or logo no longer overwrites earlier file bytes. Sew-out photos can be added and viewed on the design page.
- Cloud backups now appear newest first, with local times and the last upload marked. Review the selected backup’s customer, order and design counts before replacing the shop. Restore reports a mismatch rather than success if the reopened shop has different counts.
- If the desktop loses the result of a cloud database replacement, it stops shop access and asks for a restart instead of assuming it is safe to retry.
- Saving general settings no longer reverts a separately saved cloud backup destination, credentials or schedule.
- Self-managed cloud restore now checks the downloaded SQLite database, saves a separate recovery copy and waits for the replacement to finish before reopening. Settings explains credential re-entry and which files each backup includes. Fixed S3 client initialization and the connection check.

## [1.1.4] - Unreleased

### Security
- New full backups omit the local credential key. On a different machine, re-enter any credentials the restore reports as unreadable. Legacy full backups can still be restored; keep those archives private.
- The local PostgreSQL password is encrypted in the credential vault. Existing local settings are migrated on startup without syncing the password to the hosted vault.

### Changed
- Full backups take a consistent SQLite snapshot, including committed changes still in the write-ahead log. Restored database and key files have owner-only permissions on Unix.
- Pantone® TCX swatches are described as screen approximations, not official Pantone values.

### Fixed
- **Linux: backups now include the shop database (#25).** On Linux the database lives in `~/.config/com.huginnindustries.bobbinboss/`, but every backup path looked in `~/.local/share/…`. As a result:
  - **Full backup** zips contained images, designs and settings but **no database**, and restoring one put any database it contained where the app never reads it.
  - **Back Up Now / automatic backups** and **Export Database** failed.
  - **Cloud backup** upload failed, and cloud restore wrote to the wrong place.
  - The **customer portal** couldn't open the database.

  All of these now use the database's real location. Full backups have the same layout on every platform, and old backups still restore. **Linux users: make a fresh full backup after updating.** Windows and macOS were not affected.

  Older Linux full backups normally have no database, and restoring one leaves your current database alone. The exception is a Linux backup taken after a cloud restore, or after restoring a Windows/macOS backup: it may contain an outdated database, and restoring it now replaces the current one. On Linux, the replaced database is kept in `~/.config/com.huginnindustries.bobbinboss/.pre-restore-<timestamp>/`.
- Restoring a backup that contains the database now moves aside any leftover SQLite WAL/SHM files from the current database, so SQLite can't replay a stale log onto the restored data. They are kept in the pre-restore snapshot.

## [1.1.3] - 2026-12-12

### Security
- **Hardened external URL fetching against SSRF via redirects, DNS, and IPv6.** Web pages fetched for Customer Finder could previously reach private addresses: a public page could redirect to `169.254.169.254` or a router, a public name could resolve to `127.0.0.1`, and private IPv6 forms such as `::ffff:127.0.0.1`, `fc00::/7` and `fe80::/10` (and any bracketed IPv6 literal) were not blocked. The built-in fetcher now resolves the host itself, refuses any non-public address (including IPv4 embedded in mapped, compatible, NAT64 and 6to4 IPv6), connects only to the addresses it checked, validates every redirect hop (at most 5), refuses URLs with embedded credentials, bypasses system HTTP proxies so the address check can't be sidestepped, and identifies itself as `Aimbroidery/<version>` instead of a browser.
- **Crawl4AI is only partly covered.** If you set a Crawl4AI endpoint, Crawl4AI fetches pages itself. Aimbroidery now refuses targets that are or resolve to non-public addresses and drops results that Crawl4AI reports were redirected to one, but it cannot stop a DNS answer that changes between its check and Crawl4AI's fetch. Run Crawl4AI on a network that can't reach sensitive services, or leave the endpoint empty to use the built-in fetcher.
- **Local-service clients no longer follow redirects.** The Ollama proxy and the Crawl4AI request itself now refuse redirects instead of following them.
- **Web search API key encrypted at rest.** The Serper / SerpAPI / Google key was stored in plaintext in the settings table. It is now vault-encrypted like other credentials, and existing values are encrypted on the next launch.

### Fixed
- Fetched pages longer than the length limit no longer crash when the cut falls inside a multibyte character.
- The Ollama and Crawl4AI endpoint check now accepts bracketed IPv6 loopback and applies the IPv4 rules to IPv4-mapped addresses (`::ffff:a.b.c.d`). The IPv4 rules are unchanged from 1.1.2.

## [1.1.2] - 2026-12-11 (first public release)

### Security
- **npm advisories cleared (`pnpm audit --audit-level high` exits 0)** — dompurify 3.5.0 (GHSA-hrxw-jjj6-2g2j), react-router-dom ^7.18.5 (GHSA-2rq8-3rm6-2w8f, GHSA-qhgm-jj2j-75wj), vite ^7.3.7 (GHSA-587h-7wmj-h5pm), undici override ^7.30.1 (four advisories) and ws override ^8.23.0 (GHSA-37g9-w4hg-h9qr).
- **zod 3 → 4** (GHSA-mrhx-c7xc-m3w5) — `z.record` now names its key schema and `.passthrough()` became `.loose()`; new schema tests cover both.
- **RustSec advisories** — Lockfile updates for lettre 0.11.26, rustls 0.23.48, rustls-webpki, cookie, serde_json, tokio, url, webpki-roots, zstd and others. The backup restore path moves to zip 9, built with only the deflate codec; restore still confines every entry with `enclosed_name()` plus a destination check.
- **Stricter backup restore** — Restore now rejects archive entries that are absolute, carry a drive prefix, use `..` with either slash style, or are symlinks, instead of relying on path normalization.
- **CI hardening** — Workflows run with a read-only token (only the release job can write), every action is pinned by commit SHA, and Dependabot covers npm, cargo, and GitHub Actions.

### Changed
- **Hosted-companion design documents moved out** — The private backend's design, billing, infrastructure, and strategy documents now live with that service. `docs/HOSTED-BOUNDARY.md` describes what the desktop app needs to know.
- **Public documentation** — README gains download/install instructions (including unsigned-installer guidance), a privacy note, and the contributor build command; DEV-GUIDE lists Linux and macOS prerequisites; AGENTS.md now points to CLAUDE.md.
- **CI** — Also checks third-party notices, `cargo fmt`, and `cargo test` on every PR.
- **Demo data** — Uses `.example` domains, fictional businesses and fictional addresses.
- **Shared hosted contracts trimmed** — `shared/types` keeps only the types the desktop client imports.

### Fixed
- **Third-party notices** — Regenerated, so the release workflow's notices check passes and bundles list only shipped dependencies.
- **Attribution** — `NOTICE` reproduces the MIT license for code adapted from pi-coding-agent (`compaction.ts`, `sessionBridge.ts`).

### Removed
- **Unused `aws-config` Rust dependency.**

## [1.1.1] - 2026-10-12

### Security
- **`basic-ftp` advisory (GHSA-c475-qrg2-pj4r, high)** — The transitive `basic-ftp` (reached via `pi-ai` → `proxy-agent` → `get-uri`) is overridden from 5.3.1 to 6.2.x, the first line with the fix for the quadratic-time directory-listing parser. No 5.x patch exists; the `Client` API that `get-uri` uses (`access`, `lastMod`, `list`, `downloadTo`, `close`) is unchanged in 6.x.
- **`dompurify` 3.4.15 → 3.4.16** — Picks up the upstream `IN_PLACE` sanitization fixes. The workspace override is bumped together with the direct dependency, since the override alone pins the resolved version.
- **`source-map-js` advisory (GHSA-68fv-2mgg-jv7q, high)** — Build-time only (Vite, Tailwind, PostCSS); a `^1.2.2` override picks up the fix for the event-loop denial of service via indexed source-map section offsets. Not shipped in the app bundle or the third-party notices.
- **Third-party notices** — `src-tauri/THIRD-PARTY-NOTICES.txt` updated for the new `basic-ftp` and `dompurify` versions; license metadata and texts are byte-identical to the previous versions.
- **Rust dependency advisories cleared** — `rusqlite` 0.31 → 0.32 so `sqlx` can move 0.8.0 → 0.8.6 (fixes the SQLx binary-protocol misinterpretation advisory affecting PostgreSQL/LAN mode), and `aws-sdk-s3` now uses the AWS SDK's rustls 0.23 client instead of the legacy hyper 0.14 / rustls 0.21 path, which removes `rustls-webpki` 0.101 (malformed-CRL denial-of-service advisory) from the build. Third-party notices regenerated.

### Fixed
- **Direct `rand` dependency removed** — `cloud_backup.rs` now takes `RngCore` from `aes-gcm`'s re-exported `rand_core` (the trait its `OsRng` actually implements), so `rand` major releases no longer break the Rust build. Backup encryption behavior is unchanged.

### Removed
- **Portal web frontends** — The `portal/` (account/billing) and `customer-portal/` (order/proof/invoice) SPAs were removed from the community repository. They are frontends for the hosted companion service that is not operated for this release, could not be exercised without its private backend, and now live in the proprietary companion repository next to that backend. The pnpm workspace, CI, root build scripts, docs, and publication tests no longer reference them; `shared/types/` stays because the desktop client imports it.

## [1.1.0] - 2026-09-20

### Added
- **Bring-your-own AI provider picker** — Settings → AI Assistant now offers Ollama (local), Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, Mistral, and any OpenAI-compatible endpoint (LM Studio, vLLM, DeepSeek, Together, …). Model lists come from the `pi-ai` registry with a free-text model id for anything newer, each provider links to where its API key is created, and the key field can be revealed. Keys are encrypted on the local machine and only sent to the selected provider; existing Anthropic/OpenAI/Ollama settings are preserved.
- **Set up AI shortcut** — The chat's "No AI provider configured" message links to `/settings?section=ai`, and Settings can now open and scroll to a section from a link.
- **Provider catalog tests** — `providerCatalog.test.ts` and `providerConfig.test.ts` (18 cases) cover settings keys, registry lookups, model fallbacks, and per-provider resolution.

### Changed
- **Hosted services hidden** — No hosted backend is operated for the community release, so the cloud-account panel, the hosted AI provider and its usage/budget UI, cloud customer-portal sync, and the QuickBooks OAuth page, sync badges, and AI skill are hidden. The client code stays fail-closed behind `HOSTED_SERVICES_ENABLED` (`src/lib/featureFlags.ts`, built with `VITE_ENABLE_HOSTED_SERVICES=true`). The in-app guide, README, and contributor docs describe these as roadmap items; CSV/IIF accounting export remains available.
- **Documentation** — README, agent context, contributor guide, planning roadmap, launch checklist (now split into the community desktop release and the deferred hosted companion), and the brand/publication ledger reflect the community-only boundary.

### Fixed (ported from the private development repository, CodeCartographer v2 audit)
- **Full-backup restore** — Zip entries are containment-checked (zip-slip) and extracted to a staging directory, overwritten files are snapshotted, and the swap rolls back on failure.
- **SQLite → PostgreSQL migration** — Each table migrates in a transaction with rollback, so a row failure cannot leave a half-migrated table.
- **CSV import** — Quoted fields containing embedded newlines no longer split records.
- **Backup restore errors** — A failed restore that also fails to reopen the database now surfaces both failures instead of hiding the second.
- **LAN portal status** — A portal server that exits on its own is no longer reported as running.
- **Task Planner** — Dependency-blocked tasks show the blocked state and cannot be advanced manually.
- **Automation rules** — Trigger types that could never fire are no longer selectable.
- **AI tools** — A skill that throws returns a structured error to the assistant instead of crashing the tool loop.

### Security
- **Dependency audit clean** — `pnpm audit --audit-level high` went from 32 advisories (16 high) to 2 low (build tooling only): the July override pins became semver floors, `pi-ai`/`pi-agent-core` moved to 0.73, and react-router-dom, dompurify, vitest, Vite, Tailwind, and the Tauri JS packages were updated. `Cargo.lock` was refreshed to current semver-compatible crates and the bundled third-party notices regenerated.

## [1.0.2] - 2026-07-15

### Security and Publication Readiness
- **Dependency remediation** — Updated vulnerable runtime and build dependencies, moved SheetJS to its integrity-pinned official 0.20.3 distribution, and reduced the audited graph to two accepted low-severity development-tool advisories with no critical, high, or moderate findings.
- **Rendered-content hardening** — Sanitized AI-generated Markdown and HTML email bodies with explicit DOMPurify policies, removed active/remote email content, tightened iframe sandboxing, and escaped portal tokens before embedding them in inline JavaScript.
- **Supply-chain policy** — Pinned pnpm 11, restricted dependency lifecycle scripts, and added a high-severity audit gate to CI.
- **Signed updates** — Provisioned password-protected updater signing, enabled signed updater artifacts, restored updater/process runtime permissions, and configured the canonical GitHub release endpoint.
- **Binary license compliance** — Added reproducible JavaScript and Rust third-party notice generation, fail-closed release validation, and bundled LICENSE/NOTICE resources for every native package.
- **Public-source boundary** — Added automated checks for proprietary directories, generated artifacts, licensing metadata, product identifiers, release automation, source-export exclusions, documentation governance, and relative links.
- **Sanitized source snapshot** — Removed tracked runtime/build artifacts and the stale standalone marketing mockup, and excluded private AI workspaces, frozen historical material, and internal review reports from source exports.

### Changed
- **Release automation** — Added both portal builds to CI, synchronized release tooling with the pinned package manager, rejected mismatched version tags, and made release links repository-relative.
- **Canonical repository** — Established `TheAmericanMaker/Aimbroidery` as the community-source repository while retaining the historical development repository privately.
- **Companion boundary documentation** — Removed private-backend build, deployment, and administration instructions that cannot run from the community checkout.

## [1.0.1-beta.1] - 2026-07-14

### Fixed — Windows Application Metadata
- **Aimbroidery-native descriptions** — Replaced the stale `shop-tools` description embedded in Windows executable and installer metadata with explicit Aimbroidery bundle descriptions and publisher information.
- **Upgrade-safe installer version** — Bumped desktop package metadata to 1.0.1 so Windows recognizes the corrected installer as a replacement for the 1.0.0 test build.

### Security — First-Run Owner Credentials
- **No default owner password** — New installations require an owner username and 12+ character password before the application can be used.
- **Explicit trusted-workstation sign-in** — Automatic owner sign-in is opt-in and stored only on the local workstation; signing out clears the trust setting.
- **Existing-account compatibility** — Accounts migrated with `must_change_password` continue through the forced password-change flow.

### Changed — Open-Source Service Boundary
- **Community application unrestricted** — All local and self-managed functionality is available without invoice, seat, workstation, or feature-tier limits.
- **Legacy desktop licensing removed** — Deleted local capability/tier checks, upgrade prompts, invoice-cap enforcement, workstation/seat enforcement, and offline license validation.
- **Hosted services separated** — Optional Huginn-operated services require explicit configuration and cloud JWT authentication; connecting or disconnecting them does not affect local features.
- **Documentation reconciled** — Updated public, contributor, developer, agent, roadmap, and LAN guidance and added regression coverage for the accepted boundary.

### Fixed — Linux NVIDIA/Wayland Rendering
- **Automatic WebKitGTK compatibility fallback** (`src-tauri/src/linux_rendering.rs`) — Linux Wayland sessions using the proprietary NVIDIA driver now start through XWayland with WebKitGTK DMA-BUF rendering disabled. This prevents startup `Error 71` failures and blank or ghosting windows caused by failed GBM buffer allocation. Explicit `GDK_BACKEND` and `WEBKIT_DISABLE_DMABUF_RENDERER` user overrides remain unchanged; X11 and non-NVIDIA Wayland sessions are unaffected.

## Earlier history

Development before 1.0.1-beta.1 took place in a private repository that also held the proprietary hosted companion. Its detailed log is not reproduced here; the features it describes that ship in the desktop app are documented in `README.md` and `PLANNING.md`.
