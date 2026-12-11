# Aimbroidery Launch Checklist

Single-source release gate for the community desktop application. Use it for every desktop release. Go-live gates for the optional hosted companion are maintained with that private service, not here, and never gate a community release.

> **Product boundary.** The Apache-2.0 community application includes all local and self-managed functionality without invoice, seat, workstation, or feature-tier limits. No hosted backend is operated for the community release; the hosted-service client code stays behind `HOSTED_SERVICES_ENABLED` (`src/lib/featureFlags.ts`) and its surfaces are hidden.
>
> **Repository boundary.** The hosted backend is maintained in a separate proprietary repository. See [`HOSTED-BOUNDARY.md`](HOSTED-BOUNDARY.md) for what this repository contains.

> **Convention.** Every item is binary — it's either done and verified, or it's a blocker. "Kinda done" is not a valid state at launch.

---

# Part A — Community desktop release

## A1. Release commit

- [ ] `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` carry the same version, `src-tauri/Cargo.lock` records it, and `desktopBrandingBoundary.test.ts` pins it.
- [ ] `CHANGELOG.md` has a dated heading for this version; `[Unreleased]` is empty.
- [ ] `git diff --check` is clean and no generated artifacts (`dist/`, `*.tsbuildinfo`, `*.pid`, portal build info) are tracked.
- [ ] Community builds do not set `VITE_ENABLE_HOSTED_SERVICES`; a fresh install shows no cloud-account, hosted-AI, usage-budget, cloud-portal-sync, or QuickBooks OAuth surface.

## A2. Verification (from the exact release commit)

- [ ] `pnpm install --frozen-lockfile`, `pnpm audit --audit-level high` (0 high/critical), `pnpm exec tsc --noEmit`, `pnpm test`, `pnpm build`.
- [ ] `cd src-tauri && cargo check --all-targets && cargo clippy -- -D warnings && cargo test`.
- [ ] `pnpm tauri info` reports no version mismatch between Tauri crates and `@tauri-apps/*` packages (after any `cargo update`, bump the npm plugin packages to the same major/minor), and `pnpm tauri build` completes locally on at least one platform.
- [ ] `pnpm notices:check` reports `third_party_notices_current=true` (regenerate with `pnpm notices:generate` after any dependency change).
- [ ] Current-tree secret scan is clean with the approved scanner; record the tool, version, and command in the release ticket.
- [ ] CI is green on the release commit (the Lint, Test & Build Check job).

## A3. Manual smoke on a real build (at least Windows and Linux; macOS when a signed build exists)

- [ ] Fresh install: first-run owner creation blocks until a 12+ character password is set; the onboarding wizard completes.
- [ ] Upgrade install over the previous release keeps the database, images, backups, vault, and AI sessions (the Tauri identifier is unchanged).
- [ ] Settings → AI Assistant: pick a local Ollama model and one API-key provider, **Test Connection** succeeds, keys survive an app restart and are stored as `enc:v1:` values.
- [ ] Settings → Web Search API: a Serper/SerpAPI/Google key passes **Test Connection** and Customer Finder returns results.
- [ ] Customer Portal: the LAN portal starts, a customer order link opens from another device on the LAN, and the owner dashboard token rotates.
- [ ] Backups: create a full backup, restore it into a fresh install, and confirm records and images are intact.
- [ ] Linux: the app starts on X11 and Wayland (including the NVIDIA/Wayland fallback described in the README).

## A4. Signing, tag, and release

- [ ] `gh secret list` shows `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; the private key and password have an offline encrypted backup (`DEV-GUIDE.md`, "Auto-updater setup").
- [ ] `tauri.conf.json` keeps `createUpdaterArtifacts: true`, the existing `plugins.updater.pubkey`, and the canonical `latest.json` endpoint.
- [ ] Push the `v<version>` tag; every serialized platform job in `release.yml` completes.
- [ ] Inspect the draft release: installers for Windows (`.msi`, `.exe`), macOS (`.dmg`, `.app.tar.gz`), and Linux (`.AppImage`, `.deb`, `.rpm`) plus their `.sig` files are attached and `latest.json` lists all platforms.
- [ ] Verify one updater signature against the public key and confirm an installed previous release detects and applies the update.
- [ ] Publish SHA-256 hashes in the release notes, then publish the release.

## A5. Publication and documentation

- [ ] The historical private repository remains private and un-rewritten; this repository is the only public source of truth.
- [ ] `README.md`, the in-app guide, `CONTRIBUTING.md`, and the agent context describe the community boundary and list hosted services as roadmap items.
- [ ] `SECURITY.md` points at GitHub Private Vulnerability Reporting; Dependabot alerts are enabled on the repository.
- [ ] Repository visibility is switched to public only after every item above is checked; the first public binary release is built from a tag in this repository.

## A5a. Public repository publication

- [ ] Active runtime source contains no hard-coded unowned or retired domain fallback; unset external destinations render unavailable.
- [ ] Current tree secret scan is clean (`gitleaks dir . --redact`); the command, tool version, and redacted result are attached to the release PR.
- [ ] Full Git history secret scan of the prospective public repository is clean (`gitleaks git . --log-opts=--all --redact`), and any credential ever committed to a private predecessor has been rotated.
- [ ] A sanitized current-tree snapshot was produced without copying `.git`, proprietary backend history, raw audit workspaces, local artifacts, or credentials.
- [ ] The sanitized snapshot preserves Apache-2.0 licensing, NOTICE content, and appropriate contributor attribution.
- [ ] The snapshot was initialized as a new private repository and independently re-scanned before visibility changed.
- [ ] Any support contact shown to users uses a verified owned domain; otherwise only GitHub Issues and Private Vulnerability Reporting are advertised.

## A6. Go / No-Go and rollback

- [ ] Walk Part A top to bottom at T-24h; any unchecked box is a blocker unless deferred in writing with an owner and date.
- [ ] Roll back by unpublishing (or marking as pre-release) the GitHub release so `latest.json` no longer advertises it, then fix forward with a patch tag. Desktop data is never migrated destructively between minor releases, so a downgrade reinstall is safe.
