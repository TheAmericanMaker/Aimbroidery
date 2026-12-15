# Developer Guide

A quick reference for working with the shop-tools codebase.

---

## Prerequisites

Before you can run the app, install the following:

1. **Node.js 22** (LTS) — https://nodejs.org. Vite 7 needs Node `^20.19` or `>=22.12`; CI and releases use Node 22.
2. **pnpm 11** — the version is pinned in `package.json` (`packageManager`). Run `corepack enable` once and pnpm picks it up, or `npm install -g pnpm@11`.
3. **Rust** (stable) — https://rustup.rs
4. **Tauri v2 system dependencies** for your platform (full details: https://tauri.app/start/prerequisites/):
   - **Windows:** WebView2 runtime (pre-installed on Windows 10/11) and the Visual C++ build tools ([Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) or full Visual Studio).
   - **Linux (Debian/Ubuntu):** `sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libssl-dev build-essential` (the same packages CI installs). Fedora: `sudo dnf install webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel openssl-devel` plus the "C Development Tools and Libraries" group.
   - **macOS:** Xcode Command Line Tools (`xcode-select --install`).
5. **VSCodium** (or VS Code) — recommended editor

---

## Daily Workflow

### Install dependencies

Run this after cloning the repo or whenever `package.json` changes:

```bash
pnpm install
```

### Start the app in development mode

```bash
pnpm tauri dev
```

This does two things: starts the Vite dev server (hot-reloading frontend) and compiles/runs the Rust backend. The first build takes several minutes (456+ Rust crates). Subsequent runs are fast since only changed code recompiles.

### Build for production

```bash
pnpm tauri build
```

Produces the platform's installers in `src-tauri/target/release/bundle/` (Windows `.msi`/`.exe`, macOS `.dmg`/`.app`, Linux `.deb`/`.rpm`/`.AppImage`). The final app is typically 5–10 MB.

`tauri.conf.json` sets `createUpdaterArtifacts: true` so official releases ship signed updater bundles. Without the project's signing key, `pnpm tauri build` produces the installers and then exits with "A public key has been found, but no private key". For local and contributor builds, turn updater artifacts off:

```bash
pnpm tauri build --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

---

## Opening a Terminal in the Project Folder

**From VSCodium/VS Code:** Open the project folder, then press `` Ctrl+` `` to open the integrated terminal. It starts in the project directory automatically.

**From File Explorer:** Navigate to the project folder, click the address bar, type `cmd` (or `powershell`), and press Enter.

**From an existing terminal:**

```bash
cd "C:\Users\YourName\Documents\GitHub\Aimbroidery"
```

Quote the path if it contains spaces.

---

## Common Issues & Fixes

### "pnpm/tauri is not recognized as a command"

The `node_modules` folder is missing. Run `pnpm install` first, then retry.

### Tauri build fails with "Permission ___ not found"

This means there's an unrecognized permission name in `src-tauri/capabilities/default.json`. Check the error message for the invalid permission name and correct it. The full list of valid permissions is printed in the error output.

**After fixing the JSON file**, you must clear the Rust build cache or it will keep using the old config:

```bash
cd src-tauri && cargo clean && cd .. && pnpm tauri dev
cd src-tauri && cargo clean && cd .. && pnpm tauri build
```

**General rule:** Any time `src-tauri/capabilities/default.json` is modified, run `cargo clean` in `src-tauri` before rebuilding. The Tauri build script caches permission resolution and won't pick up changes otherwise.

The rebuild after `cargo clean` takes several minutes since all crates recompile from scratch.

### App opens but shows no data / empty state

The SQLite database is stored in the OS app config folder (the same as AppData on Windows and macOS; `~/.config/…` on Linux), separate from the build. It should persist across recompiles. If data appears missing, it may be a race condition in the DB initialization — check the browser dev console (right-click in the app window → Inspect → Console) for errors.

Database location:

```
Windows: C:\Users\<username>\AppData\Roaming\com.huginnindustries.bobbinboss\embroidery_shop.db
macOS:   ~/Library/Application Support/com.huginnindustries.bobbinboss/embroidery_shop.db
Linux:   ~/.config/com.huginnindustries.bobbinboss/embroidery_shop.db
```

### Build is slow

First builds compile 456+ Rust crates and take several minutes. This is normal. After the first build, incremental compilation makes subsequent builds much faster (usually seconds for frontend-only changes, ~30s for Rust changes).

---

## Key Directories

| Path | What's there |
|------|-------------|
| `src/` | React frontend (pages, components, utilities) |
| `src/pages/` | Route page components (Dashboard, Orders, Designs, etc.) |
| `src/components/` | Shared UI components (Layout, SearchModal, ImageUploader, etc.) |
| `src/lib/` | Business logic (database.ts, pricing.ts, backup.ts, theme.ts, etc.) |
| `src/lib/repositories/` | Data access layer — 18 repository modules replacing direct SQL calls |
| `src/lib/ai/` | AI provider abstraction (Ollama, Anthropic, OpenAI), tool calling, skill framework |
| `src/lib/ai/skills/` | AI skill modules — 22 skills: read (lookup, check, draft, calculate) and write (create, update, adjust) + prospect skills |
| `src-tauri/` | Rust backend (SMTP sending, IMAP mailbox, plugin config, permissions) |
| `src-tauri/src/` | Rust source: `smtp.rs` (email sending + attachments), `imap.rs` (mailbox fetch/read/delete), `cloud_backup.rs` (S3 + AES-256), `web_search.rs` (Serper.dev/SerpAPI/Google Custom Search + Crawl4AI scraping), `lib.rs` (Tauri command registration) |
| `src-tauri/capabilities/` | Tauri permission config (what the app is allowed to do) |
| `src-tauri/target/` | Rust build output (can be deleted safely with `cargo clean`) |
| `shared/types/` | TypeScript interfaces shared with the separately maintained hosted companion (types only, no runtime code) |
| `.github/workflows/` | CI (`ci.yml`) and Release (`release.yml`) GitHub Actions |
| `tools/` | Standalone utility scripts (e.g. `folders-to-csv.py` for bulk customer import from folder names) |

---

## Database

The app uses SQLite via `@tauri-apps/plugin-sql`. The database file lives in the OS app data directory, not in the project folder.

**Windows:** `C:\Users\<username>\AppData\Roaming\com.huginnindustries.bobbinboss\`

**macOS:** `~/Library/Application Support/com.huginnindustries.bobbinboss/`

**Linux:** two folders. tauri-plugin-sql opens the database relative to the app *config* dir, and everything else uses the app *data* dir:
- `~/.config/com.huginnindustries.bobbinboss/`: `embroidery_shop.db` and its `-wal`/`-shm` files
- `~/.local/share/com.huginnindustries.bobbinboss/`: everything below except the database

Code that copies or replaces the database must use `database_dir()` (Rust) or `getDatabaseFilePath()` (TypeScript), never the app data dir.

Files stored there:
- `embroidery_shop.db` — the main database
- `embroidery_shop.db-shm` and `.db-wal` — SQLite write-ahead log files (normal)
- `designs/` — imported stitch files (with SHA-256 hash prefixes)
- `images/` — attached images
- `backups/` — auto-backup snapshots

**The database is NOT affected by recompiling.** Only code changes trigger rebuilds; your data stays safe.

---

## Testing

The project uses **Vitest** for unit testing. Test files live alongside their source files with a `.test.ts` suffix.

### Run tests

```bash
pnpm test              # Run all tests once
pnpm test -- --watch   # Run tests in watch mode (re-runs on file changes)
```

### Current test coverage (438 tests, 40 files)

The table lists the main suites; run `pnpm test` for the full list.

| File | Tests | What's covered |
|------|-------|----------------|
| `src/lib/ai/providerCatalog.test.ts` | 8 | Bring-your-own provider catalog: unique settings keys, pi-ai registry lookups, model building and fallbacks |
| `src/lib/ai/providerConfig.test.ts` | 10 | Loading/saving provider settings and resolving the model/key for each provider kind |
| `src/lib/publicationBoundary.test.ts` | 10 | Public source snapshot boundaries: licensing, release automation, notices, repository links |
| `src/lib/ai/ai.test.ts` | 16 | Skill registry validation, Ollama server management (via Tauri invoke mocks), model tool-support checking, context hallucination guard |
| `src/lib/serviceAvailability.test.ts` | 4 | Explicit hosted-service availability defaults and enablement |
| `src/lib/openSourceBoundary.test.ts` | 9 | Local feature, licensing, invoice-cap, and workstation boundary regression checks |
| `src/lib/documentationBoundary.test.ts` | 3 | Current documentation remains aligned with the community/hosted boundary |
| `src/lib/workflows.test.ts` | 17 | End-to-end workflows: order pricing, auth/RBAC, automation, and DB translation |
| `src/lib/stitchFiles/__tests__/parsers.test.ts` | 21 | Multiple embroidery stitch file format parsing |
| `src/lib/cloudBackup.test.ts` | 21 | Cloud backup configuration and scheduling logic |
| `src/lib/pricing.test.ts` | 17 | Base pricing, hat pricing, color fees, placement fees, quantity discounts, edge cases |
| `src/lib/auth.test.ts` | 17 | Password hashing/verification, role permissions (owner/manager/operator), action hierarchy |
| `src/lib/automationEngine.test.ts` | 16 | Automation rules triggering and email execution |
| `src/lib/email.test.ts` | 14 | SMTP configuration and email sending with fallback |
| `src/lib/productionAnalytics.test.ts` | 11 | Production metrics and performance analytics |
| `src/lib/databaseAdapter.test.ts` | 9 | SQL dialect translation (SQLite↔PostgreSQL), URL building, config defaults |

### Writing new tests

Tests use Vitest with explicit imports (`import { describe, it, expect } from "vitest"`). Config is in `vitest.config.ts`.

---

## Useful Commands

| Command | What it does |
|---------|-------------|
| `pnpm install` | Install/update Node dependencies |
| `pnpm tauri dev` | Run the app in development mode |
| `pnpm tauri build` | Build production installer (.msi + .exe) |
| `pnpm test` | Run Vitest test suite |
| `cd src-tauri && cargo clean && cd ..` | Clear Rust build cache (fixes stale config issues) |
| `pnpm dev` | Run just the frontend (no Tauri shell — opens in browser) |
| `pnpm tauri build 2>&1 \| tee build-output.txt` | Build and save output to file while showing in terminal |

---

## Capturing Build Errors

If you need to share build output, redirect both stdout and stderr to a file:

```bash
pnpm tauri dev > build-output.txt 2>&1
pnpm tauri build > build-output.txt 2>&1
```

The `> file 2>&1` part is important — without it, error messages won't be captured. The `2>&1` must come **after** the `>` redirect on Windows cmd.

### See output in terminal AND save to file

```bash
pnpm tauri build 2>&1 | tee build-output.txt
pnpm tauri dev 2>&1 | tee dev-output.txt
```

This shows all output in your terminal while also writing it to the file. Useful when you want to watch the build live but still have the log to share or review later.

---

## Architecture Layers

The codebase follows a layered architecture established in Phase 0:

```
Pages (src/pages/)          → UI components, call repositories
  ↓
Repositories (src/lib/repositories/)  → Data access, SQL queries
  ↓
DatabaseAdapter (src/lib/databaseAdapter.ts) → SQL dialect translation (SQLite ↔ PostgreSQL)
  ↓
Database (src/lib/database.ts)        → Connection, schema, migrations
```

- **Repositories:** 21 modules (customer, order, design, invoice, threadSpool, settings, dashboard, report, user, ai, mailbox, prospect, calendar, jobExpense, inventoryTransaction, trash, supply, purchaseOrder, portal, task, sessionIndex). All SQL lives here — page components never call `query()`/`execute()` directly.
- **Service boundary:** `src/lib/serviceAvailability.ts` represents optional hosted-service availability. All local and self-managed features remain unrestricted.
- **Auth:** `src/lib/auth.ts` — Password hashing with bcryptjs. `src/lib/permissions.ts` — Role-based access control (18 actions, 3 roles: owner/manager/operator).
- **AI:** `src/lib/ai/` — Bring-your-own provider catalog (`providerCatalog.ts`: Ollama, Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, Mistral, OpenAI-compatible) and config (`providerConfig.ts`) on top of pi-agent-core/pi-ai, with tool/function calling and streaming. Context builder with tool awareness. Skill framework (`skills/`) with 30 skills: read + write + analysis + prospect + sync. Write skills require user confirmation. Tool-calling orchestration via `agentFactory.ts` and `toolAdapter.ts`. Skill subsetting via `skillRouter.ts` (30→~8-12 per request). Persistent `AIChatDrawer` survives navigation. Session storage via JSONL files (`sessionBridge.ts`) with tree-structured branching (feature-flagged via `ai_use_session_manager`).
- **Prospect Engine:** `src/lib/prospectEngine.ts` — Contact discovery uses a two-phase approach: (1) fetch the homepage and scan for internal links to contact/staff/team pages via `extractContactLinksFromHtml()`, (2) fall back to common URL patterns (/contact, /contact-us, /team, /staff, /about). When Crawl4AI is configured, `fetchWebpageWithMeta()` returns clean markdown directly (bypassing HTML extraction). Otherwise HTML extraction (`src/lib/webSearch.ts:extractTextFromHtml()`) strips nav/header/footer/aside/gallery boilerplate, prioritizes `<main>`/`<article>` content, and extracts mailto/tel links as structured contact info before sending to AI. Web search supports three providers: Serper.dev (recommended), SerpAPI, and Google Custom Search.
- **Email/Mailbox:** Full IMAP+SMTP integration spanning both layers:
  - **Rust backend** (`src-tauri/src/imap.rs`, `smtp.rs`) — Tauri commands for IMAP connection/fetch/read/delete/mark-read and SMTP sending with attachments. Uses `async-imap`, `tokio-rustls`, `mailparse`, and `lettre`.
  - **TypeScript orchestration** (`src/lib/mailbox.ts`) — Wraps Tauri `invoke()` calls with typed interfaces (`ImapConfig`, `EmailEnvelope`, `EmailFull`, `AttachmentInfo`).
  - **UI** (`src/pages/Mailbox.tsx`, `src/components/ComposeEmail.tsx`, `src/components/ImapSettings.tsx`) — Three-panel mailbox layout, compose/reply modal, IMAP settings with provider quick-fill.
  - **Data** (`src/lib/repositories/mailboxRepository.ts`) — Cache layer for offline email list + draft persistence.
  - Available locally in every installation; only provider/network readiness constrains mailbox operations.
- **Debug Logging:** `src/lib/debugLogger.ts` — Centralized debug logger with leveled logging (DEBUG/INFO/WARN/ERROR), category tags (AI/CUSTOMER_FINDER/SKILL/API/SYSTEM), circular 1000-entry buffer, and pub/sub for the Debug Console UI. **No message truncation** — full request/response content, system prompts, and tool call arguments are preserved in metadata. All AI providers, the tool loop, and the prospect engine are instrumented. The Debug Console panel is resizable (drag top edge, 150–600px) and exports via Tauri's native save dialog. To add logging to new code: `import { debugLog } from "./debugLogger"` then call `debugLog.ai("INFO", "message", { metadata })` or use `.customerFinder()`, `.skill()`, `.api()`, `.system()` convenience methods.
- **Shared UI Components:** `LoadingSpinner.tsx` (centered spinner with configurable message, used on 10 data-fetching pages) and `EmptyState.tsx` (reusable empty view with icon, title, description, and optional action link). Settings page uses a collapsible accordion pattern (matching `UserGuide.tsx`) with 16 sections, `Set<string>` open-state tracking, and expand/collapse all.
- **Store:** `src/lib/store.ts` — Zustand global state for current user (with login/logout/hydrateAuth), connectivity, AI budget, and UI state.

---

## Hosted Companion Boundary

The Huginn Industries hosted backend and internal admin console are maintained in a separate proprietary companion repository. Their source, local-development stack, deployment commands, infrastructure configuration, and operational runbooks are intentionally not included here. This community checkout builds and tests only the desktop application.

No hosted backend is operated for the community release, so the desktop app hides every hosted-service surface by default: the cloud-account panel, the hosted AI provider and its usage/budget UI, cloud customer-portal sync, and the QuickBooks OAuth broker. The client code is kept (fail-closed) behind one build-time switch in `src/lib/featureFlags.ts`:

```bash
# Build with the hosted-service surfaces visible (companion deployments only)
VITE_ENABLE_HOSTED_SERVICES=true pnpm tauri build
```

Leave the variable unset for community builds. The account-portal and customer-portal web frontends for those hosted services live in the proprietary companion repository alongside the backend they call.

---

## Credential Encryption

All sensitive credentials (SMTP passwords, IMAP passwords, cloud backup keys, AI API keys) are encrypted at rest using AES-256-GCM in every local installation. This happens automatically — no user action required.

The encryption key is stored separately from the database at:

```
Windows: C:\Users\<username>\AppData\Roaming\com.huginnindustries.bobbinboss\vault\vault.key
macOS:   ~/Library/Application Support/com.huginnindustries.bobbinboss/vault/vault.key
Linux:   ~/.local/share/com.huginnindustries.bobbinboss/vault/vault.key
```

The key is generated automatically on first run. Encrypted values in the database are prefixed with `enc:v1:` so they're easy to identify. Any existing plaintext credentials are auto-migrated to encrypted form on app startup.

If you need to reset encryption (e.g., moving a database to a new machine), delete `vault.key` — a new key will be generated, but previously encrypted values will be unreadable and will need to be re-entered.

**Full backups and the key (since 1.1.4).** Full Export leaves `vault/` out of the zip, so a backup file alone cannot decrypt the stored credentials (GHSA-72fj-j5w2-7m8m). The zip is created owner-only (`0600`) on Linux/macOS. On restore (`src-tauri/src/backup_security.rs`):

- New backups carry no key, so this computer's key is kept and restoring on the same computer keeps every credential working.
- Credentials in the restored database that the key in effect can't decrypt are listed in the restore report and shown to the user to re-enter. Their stored values are left unchanged, and `credentialVault` reads them as "not set".
- Older backups (1.1.3 and earlier) that contain `vault/vault.key` still restore: their key is applied together with their database (the replaced key is kept in `backups/pre-restore-<ts>/vault/`), ignored if the backup has no database and this computer already has a key, and installed if this computer has none.
- The restored database and key are set to `0600` (`vault/` to `0700`) on Linux/macOS.

---

## CI/CD Pipeline

Two GitHub Actions workflows live in `.github/workflows/`:

### `ci.yml` — Continuous Integration

Runs on every push to `main`/`develop` and on pull requests to `main`. Audits dependencies, verifies the third-party notices file, checks TypeScript compilation, runs Vitest, builds the Vite frontend, and runs `cargo check`, `cargo clippy -D warnings`, `cargo fmt --check` and `cargo test` on the Rust backend. Actions are pinned by commit SHA and the workflow token is read-only. The separately maintained hosted companion is not built from this repository.

### `release.yml` — Release Build

Triggered when you push a version tag (`v*`). Builds cross-platform Tauri installers (Windows `.msi`, macOS `.dmg`, Linux `.deb`/`.AppImage`) and creates a draft GitHub Release with signed update bundles.

**Required GitHub Secrets for releases:**

| Secret | How to get it |
|--------|---------------|
| `TAURI_SIGNING_PRIVATE_KEY` | Run `pnpm tauri signer generate -w ~/.tauri/shop-tools.key` — the private key content |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The password you set during key generation (if any) |

**Optional secrets for code signing:**

| Secret | Purpose |
|--------|---------|
| Windows: `TAURI_SIGNING_IDENTITY` | EV code signing certificate subject name |
| macOS: `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | Apple Developer notarization |

### Auto-updater setup

The desktop app checks the canonical GitHub Release `latest.json` endpoint through
the Tauri updater plugin. Updater artifacts, runtime plugins, permissions, public
key configuration, and encrypted GitHub Actions secrets are provisioned. Release
matrix jobs run serially because each platform merges its signed artifacts into
the same updater manifest.

The updater private key and password must never be committed or printed. Keep an
offline encrypted backup; losing either prevents future clients from accepting
updates. Before tagging a release:

1. Confirm `TAURI_SIGNING_PRIVATE_KEY` and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` exist with `gh secret list` (the command
   shows names only, not values).
2. Run `pnpm notices:check`, the full test/build matrix, and a signed local bundle
   on a supported platform. Generate notices with the same `cargo-about` version
   the release workflow pins (`cargo install cargo-about --version 0.9.1 --features cli`);
   other versions produce a different file and fail the release check.
3. Verify generated updater signatures against the public key in
   `src-tauri/tauri.conf.json`.
4. Push the matching `v<package-version>` tag and wait for every serialized
   platform job to complete.
5. Inspect the draft release and confirm `latest.json` contains Windows, macOS,
   and Linux entries before publishing it.

Key rotation requires a planned transition that keeps existing clients able to
verify the next update. Do not replace the configured public key during routine
release preparation.

### Creating a release

```bash
version=$(node -p "require('./package.json').version")
git tag "v$version"
git push origin "v$version"
```

The release workflow will build installers for all platforms and create a draft GitHub Release. Review it, then click "Publish" in the GitHub UI.

---

## Parent Company

shop-tools is a product of **Huginn Industries**. The Tauri app identifier is `com.huginnindustries.bobbinboss`; it remains intentionally unchanged until the separately reviewed app-data migration in `docs/BRAND-NAME-REFERENCES.md` passes every required gate.

---

## Project Status

See `PLANNING.md` for the full roadmap, current status table, and phase details. See `CHANGELOG.md` for what's been added.
