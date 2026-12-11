# Brand, Hosted Endpoints, and Publication Decisions

> **Authority.** This document is the source of truth for product naming, legacy compatibility identifiers, hosted endpoint defaults, and the eventual public-repository cutover. Historical rebrand inventories are intentionally not maintained here; use Git history when historical detail is needed.

## Current naming

| Context | Name | Rule |
|---|---|---|
| Customer-facing product | **Aimbroidery** | Use in UI, installers, exports, support copy, and current user documentation. |
| Internal project/codename | `shop-tools` | May remain in package names, Rust crate/binary names, commands, and internal architecture prose. |
| Parent company | **Huginn Industries** | Use for publisher and operated-service ownership. |
| Retired working name | `BobbinBoss` | Do not introduce in customer-visible text or new identifiers. It may remain only where compatibility or historical truth requires it. |

No production service domain is implied by the Aimbroidery name. API, account portal, customer portal, documentation, support, download, and repository URLs remain unset until Huginn Industries owns and configures the corresponding destinations.

## Hosted-service policy

The Apache-2.0 community application includes all local and self-managed functionality without invoice, seat, workstation, or feature-tier limits.

Optional hosted services are fail-closed:

- No hosted API, account portal, customer portal, support, documentation, download, or pricing URL has a production fallback.
- Remote service URLs must use HTTPS. Loopback HTTP is permitted only for local development.
- Explicit private-network HTTPS endpoints are intentionally allowed for self-managed/LAN deployments. Because the endpoint is configured by the desktop owner rather than accepted from an unauthenticated remote request, blocking RFC1918 destinations would violate the self-managed product boundary.
- Retired `bobbinboss.com` hosts are rejected even if an old installation persisted one.
- A cached JWT without a valid configured API endpoint does not activate hosted services.
- Hosted AI, QuickBooks synchronization, portal synchronization, account links, and billing links remain unavailable until their required endpoint and authentication state exist.
- Local and LAN portal behavior remains available independently.

Canonical desktop settings:

| Setting | Purpose |
|---|---|
| `cloud_auth_endpoint` | Hosted API base URL |
| `account_portal_url` | Account and billing portal base URL |
| `customer_portal_url` | Customer-facing hosted portal base URL |
| `ai_provider = hosted` | Hosted AI provider selection |
| `ai_hosted_endpoint` | Optional hosted AI endpoint override |
| `ai_hosted_quality` | Hosted AI quality preference |

Portal build variables:

| Variable | Purpose |
|---|---|
| `VITE_SUPPORT_EMAIL` | Support email shown by the account portal |
| `VITE_DOCS_URL` | Documentation link shown by the account portal |
| `VITE_GITHUB_ISSUES_URL` | Public issue tracker link |
| `VITE_DOWNLOADS_URL` | Official release/download source |

Unset variables hide the corresponding action rather than linking to a guessed or unowned destination.

## Compatibility decisions

### Tauri application identifier: keep for now

Current identifier:

```json
"identifier": "com.huginnindustries.bobbinboss"
```

Changing it changes `app_data_dir()` on Windows, Linux, and macOS. The SQLite database, images, backups, vault data, and AI sessions would appear missing without a pre-database Rust migration.

**Decision: NO-GO until all of the following are complete:**

1. A Rust startup migration copies the old app-data tree to the new identifier path before database initialization.
2. Copy failure aborts startup or safely uses the old path; the app must never continue with an apparently empty database.
3. The old tree is retained for rollback.
4. Desktop, Cargo, and package versions are synchronized and bumped.
5. Upgrade, failure, rollback, and fresh-install cases pass on real Windows and Linux beta machines.
6. Signed installer/auto-update behavior is verified.

The identifier may be migrated in a separate PR after these gates pass. It must not be changed mechanically as part of ordinary branding work.

**App-identity as a stable data anchor (CodeCartographer v2 finding 6.6 / #174).**
The identifier is the single source of the per-OS data directory, so it is treated
as a *stable identity anchor*, not a branding string. Two rules follow:

- **Desktop app:** the value in `src-tauri/tauri.conf.json` is the one true copy —
  never duplicate or hardcode it elsewhere, and never change it except through the
  gated migration above. `desktopBrandingBoundary` tests assert it stays put until
  that migration lands.
- **Any port / reimplementation (e.g. the Next.js 15 spec):** define the data-identity
  key once, up front, and pair every future rename with a copy-old-tree-to-new,
  fail-safe, rollback-retained migration — the same discipline as the gates above —
  so a rename can never silently orphan a user's database, images, backups, vault,
  or AI sessions. Carrying this rule from the start is the "renameable app-identity
  mechanism" that finding 6.6 asks for.

### Persisted hosted AI settings: migrated with read compatibility

Older installations may contain:

- `ai_provider = bobbinboss`
- `ai_bobbinboss_endpoint`
- `ai_bobbinboss_quality`

Startup migrates these to the canonical `hosted` names without overwriting already-migrated values. Runtime configuration retains legacy reads during the transition. Do not remove those reads until a later migration-retirement decision.

### PostgreSQL defaults

New configurations default to database/user `aimbroidery`. Existing saved PostgreSQL database names and users—including legacy names—remain valid and are never rewritten automatically.

### Cloud-backup storage prefix

The legacy S3 object prefix remains a compatibility identifier. Changing it without dual-read or migration support would hide existing backups. Address it only in a dedicated storage migration.

### Internal package and protocol identifiers

The following may remain because they are not customer-facing and changing them provides little value or requires coordination:

- npm workspace names containing `shop-tools`
- Rust crate/library/binary names containing `shop-tools`
- legacy hosted protocol model IDs and `X-BB-*` headers until the companion backend is migrated
- historical references in `docs/archive/`, changelog entries, commit messages, tags, and private PR records

### Repository URL

The canonical community-source repository is `https://github.com/TheAmericanMaker/Aimbroidery`. It remains private until the final publication authorization gate is approved.

Publication steps (status as of 2026-09-20):

1. ~~Keep the historical development repository private as the full archive.~~ Done — the historical repository stays private.
2. ~~Finish current-tree boundary, licensing, secret, and publication audits.~~ Done for the 1.0.2 snapshot; re-run the secret scan on the release commit.
3. ~~Scan the historical repository for secrets; rotate anything ever committed.~~ Done (no committed secrets found; see the 2026-07-14 risk assessment).
4. ~~Create a curated source snapshot without copying `.git`.~~ Done — this repository's initial commit.
5. ~~Preserve appropriate contributor attribution and Apache-2.0 notices.~~ Done (`NOTICE`, `LICENSE`, bundled notices).
6. ~~Initialize a new private repository from the sanitized snapshot.~~ Done — this repository.
7. Verify tests, builds, license boundaries, links, and secret scans on the exact release commit (`docs/LAUNCH-CHECKLIST.md` Part A).
8. Make this repository public only after every Part A gate passes.
9. Build the first public release from a tag in this repository.

Do not publicize or force-rewrite the current historical remote as a substitute for this process.

## Remediation execution status

**Last updated:** 2026-07-15

**Active publication-audit branch:** `chore/publication-readiness-audit`

**Completed private remediation PRs:** 159 and 160 in the private historical repository; their contents are represented by the verified current tree rather than inaccessible public links.

**Sanitized snapshot repository:** `https://github.com/TheAmericanMaker/Aimbroidery` (private pending final authorization)

This section is the durable handoff ledger for the pre-public remediation. Update it in the same change whenever an item changes state; do not rely on chat context as the only record.

### Completed in the remediation worktree

- [x] Baseline the branch against the current `origin/main` in an isolated worktree.
- [x] Centralize hosted API, hosted AI, account portal, and customer portal configuration.
- [x] Remove runtime fallbacks to unowned or retired production domains.
- [x] Require valid HTTPS remote endpoints, with HTTP limited to loopback development.
- [x] Make cloud auth, hosted AI, AI usage polling, portal sync, QuickBooks sync, billing links, and account links fail closed.
- [x] Prevent a cached JWT alone from activating hosted services.
- [x] Clear a JWT when the configured hosted endpoint changes, preventing cross-endpoint token reuse.
- [x] Preserve local and LAN behavior when hosted services are unavailable.
- [x] Add customer-portal-to-LAN fallback behavior.
- [x] Migrate persisted hosted AI provider/settings names with runtime read compatibility.
- [x] Preserve intentionally cleared canonical settings instead of resurrecting legacy values.
- [x] Change new PostgreSQL defaults to `aimbroidery` without rewriting existing saved connection values.
- [x] Remove active customer-visible retired branding and use Aimbroidery export/diagnostic filenames.
- [x] Change database and full-backup export filenames to Aimbroidery while preserving filename-independent restore compatibility.
- [x] Make account-portal support, docs, issue tracker, and download destinations explicit build configuration.
- [x] Remove obsolete portal seat-limiting download copy.
- [x] Add endpoint, migration, branding, documentation, and customer-portal boundary tests using RED/GREEN evidence.
- [x] Keep the Tauri identifier unchanged after the app-data/installer migration review returned NO-GO.
- [x] Add domain ownership, secret-scan, sanitized-public-snapshot, and identifier-migration launch gates.

### Verification completed

- [x] Desktop production build passed after the latest implementation fixes.
- [x] Final same-endpoint JWT preservation test passed.
- [x] Full desktop test suite passed with 375 tests after the final JWT regression coverage was added.
- [x] Account portal production build passed.
- [x] Customer portal production build passed.
- [x] Rust `cargo check` passed.
- [x] `git diff --check` passed.
- [x] Active-domain audit found retired hosted domains only in intentional rejection/migration test fixtures.
- [x] Added-line static scan found no hard-coded secret or dangerous-API match.
- [x] Independent specification review passed; its missed-backup-filename finding was fixed with RED/GREEN coverage.
- [x] Independent security review passed with notes after its apparent syntax issue was verified as a tool-rendering artifact by real compilation. Private HTTPS support is intentional for self-managed deployments.
- [x] Independent regression/maintainability review passed; stale comments and backup branding findings were resolved.
- [x] Added an anti-drift assertion that keeps the current Tauri identifier unchanged until the separate app-data migration passes its gates.

### In progress before commit

- [x] Run the final same-endpoint JWT preservation test and then rerun the complete test suite.
- [x] Re-run `git diff --check` and confirm portal build-info artifacts are absent.
- [x] Receive and resolve the independent specification-compliance review.
- [x] Receive and resolve the independent security/endpoint/JWT review.
- [x] Receive and resolve the independent regression/maintainability review.
- [x] Re-run desktop and both portal production builds after review-driven fixes.

### Completed private remediation PR lifecycle

- [x] Review the final staged file list and diff; stage only this remediation's files.
- [x] Commit the verified branch without rewriting existing history.
- [x] Push the private branch and open scoped private PR #159.
- [x] Watch all CI checks to completion; both required checks passed.
- [x] Merge only after local verification, independent reviews, and CI are green. PR #159 was squash-merged as `0c28ca2`.

### 2026-09-20 community release preparation (v1.1.0)

Decision: ship the community desktop application without any hosted backend and keep the hosted client code behind a build-time switch rather than deleting it.

- [x] Hid every hosted surface behind `HOSTED_SERVICES_ENABLED` (`src/lib/featureFlags.ts`, `VITE_ENABLE_HOSTED_SERVICES=true` to re-enable): cloud account panel, hosted AI provider and usage/budget UI, cloud portal sync, QuickBooks OAuth page/badges/skill, background portal/QuickBooks sync.
- [x] Replaced the hosted-first AI settings with a bring-your-own provider picker (Ollama, Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, Mistral, OpenAI-compatible) backed by the pi-ai registry; legacy settings names preserved.
- [x] Ported the nine CodeCartographer v2 fixes from the private development repository (`Ported-from` trailers).
- [x] Cleared `pnpm audit --audit-level high` (32 → 2 low, build tooling only) by turning the July override pins into semver floors and upgrading pi-ai to 0.73; refreshed `Cargo.lock`; regenerated third-party notices.
- [x] In-app guide, README, agent context, and contributor docs describe hosted services, the internet-facing portal, and live QuickBooks sync as roadmap items.
- [ ] Repository visibility flip, signing-secret verification, tag, and installer smoke tests remain owner actions; see `docs/LAUNCH-CHECKLIST.md` Part A.
- [x] Verify merged `origin/main` commit `0c28ca2` from a clean detached worktree: 375 tests, desktop build, account portal build, and customer portal build passed.

### Publication blockers after the private remediation PR

- [x] Install Gitleaks 8.30.1 from its checksum-verified upstream release and scan the current community-app tree. The initial three documentation-example findings were rewritten as unmistakable placeholders; the remediated tracked tree reports zero findings.
- [x] Scan all 338 commits reachable through every private ref with Gitleaks. Ten findings were reviewed by file, commit, and category without exposing values: three documentation examples, six test fixtures, and one example environment value. No real credential was identified, so no credential rotation is required from this scan. Any later evidence that a fixture was real reopens this gate and requires rotation; deleting history would not substitute for rotation.
- [x] Complete the licensing and attribution audit. Apache-2.0 metadata is explicit in every workspace manifest and the Rust package; `NOTICE` preserves Huginn Industries and James Sesler attribution. Installed dependency metadata was inventoried separately; binary-release third-party notices remain a release gate because the source snapshot does not bundle dependencies.
- [x] Complete the proprietary-boundary audit. The tracked tree contains no `server/`, `admin/`, infrastructure implementation, credential file, customer-data dump, or raw audit workspace. Local, LAN, and self-managed functionality remains unrestricted.
- [x] Complete the generated-artifact audit. Tracked portal PID/build-info files were removed and ignored. Source exports omit the private `.claude/` workspace, frozen archives, and stale internal review/design reports.
- [x] Remediate dependency audit findings above the accepted low-severity threshold. pnpm 11 now enforces lockfile supply-chain policies and reports zero critical, high, or moderate advisories. Two low-severity development-tool advisories remain (`esbuild` and `@babel/core`); neither affects the packaged application runtime, and the published compatible dependency ranges do not yet provide a non-breaking fix. SheetJS 0.20.3 is pinned to its official CDN tarball with SHA-512 integrity in the lockfile.
- [x] Complete the public-link audit against the canonical sanitized repository URL. The exact prospective 1.0.2 tree uses `TheAmericanMaker/Aimbroidery`; Lychee reported zero errors across exported Markdown, with only the intentional localhost development URL excluded.
- [x] Create a curated snapshot without private Git history or private-only artifacts using the merged historical-source archive and its enforced `export-ignore` rules.
- [x] Initialize and scan a new private repository from that snapshot. Gitleaks 8.30.1 reported zero findings on the exact staged tree.
- [x] Verify tests, desktop/Rust builds, both portal builds, links, and launch gates from the exact prospective public tree.
- [ ] Make only the sanitized snapshot repository public.
- [ ] Build the first public binary release from a commit present in that public repository.

### Publication-audit verification in the isolated worktree

- [x] pnpm 11 frozen install passed its lockfile supply-chain policy check.
- [x] Desktop Vitest suite passed: 389 tests across 32 files in the hardened 1.0.2 snapshot.
- [x] Desktop production build passed.
- [x] Account portal and customer portal production builds passed.
- [x] Rust `cargo check`, `cargo test` (11 tests), and Clippy with warnings denied passed.
- [x] Local Markdown link/fragment audit passed with zero errors.
- [x] JavaScript production dependency licenses were inventoried. The sole package lacking a manifest SPDX field, `@mistralai/mistralai` 1.14.1, bundles the Apache-2.0 license; Rust registry dependencies all declare SPDX license metadata.
- [x] Implementation commit `6731008` (tree `b23d61711553b5de3107fd2c3f98ababb474d112`) was exported with the configured `export-ignore` rules. Gitleaks 8.30.1 reported zero findings and the live Markdown-link audit reported zero errors.
- [x] The staged prospective 1.0.2 snapshot passed Gitleaks with zero findings, the live Markdown-link audit with zero errors, the 389-test desktop suite, desktop build, both portal builds, Rust check/tests/Clippy, and the pnpm high-severity audit gate. Final hardening also added DOMPurify policies for AI/email HTML and JavaScript-context escaping for embedded portal tokens.
- [x] `git diff --check` passed.
- [x] Release automation now uses the repository-pinned pnpm 11 toolchain, rejects tags that do not match the application version, and uses the Aimbroidery product name.
- [x] Resolve independent specification, security, and regression review findings for the final diff. The exact-head Codex review returned PASS WITH GAPS; its hard-coded private release-link and omitted-archive-reference findings were fixed with RED/GREEN boundary coverage. Raw scanner reports remain uncommitted by design because secret-candidate reports must not enter source history.
- [x] Open the scoped private audit/remediation PR, require green CI, merge, and verify the resulting `origin/main`. PR #161 was squash-merged as `fd64bba`; the post-merge main CI run passed both jobs.
- [x] Provision password-protected updater signing credentials, encrypted GitHub Actions secrets, updater runtime/configuration, and signed artifacts. Local DEB, RPM, and AppImage signatures verified against the configured public key, and every package includes LICENSE, NOTICE, and generated third-party notices.
- [ ] Provision Windows Authenticode and Apple signing/notarization credentials before a production binary release; then validate native signatures and notarization on platform runners.
- [ ] `cargo fmt --check` currently reports pre-existing formatting drift in unrelated Rust files. The publication work does not reformat those files; decide whether strict Rust formatting is a release gate in a separate, formatting-only change.

### Separate future work; not part of this remediation PR

- [ ] Design a pre-database Rust app-data migration for `com.huginnindustries.bobbinboss` → `com.huginnindustries.aimbroidery`.
- [ ] Add failure-safe rollback and retention of the old app-data tree.
- [ ] Test fresh install, successful upgrade, interrupted copy, insufficient disk, rollback, uninstall/reinstall, and auto-update behavior.
- [ ] Validate signed Windows installer behavior and Linux package upgrade behavior on real beta machines.
- [ ] Change the Tauri identifier only in that separately reviewed migration PR after every gate passes.
- [ ] Coordinate any legacy hosted protocol model/header rename with the proprietary backend.
- [ ] Design dual-read/copy migration before changing the legacy cloud-backup object prefix.

## Automated boundaries

The test suite must continue to prove that:

- active runtime/UI source contains no retired hosted hostname;
- hosted services are unavailable with empty configuration;
- a retained token alone cannot activate hosted services or trigger activation network traffic;
- invalid/insecure/retired endpoints are rejected;
- cloud portal links fall back to LAN when no customer portal URL exists;
- legacy AI settings migrate without overwriting canonical values;
- customer-visible export and diagnostic filenames use Aimbroidery;
- desktop/package versions remain synchronized.

## Maintenance

When adding a customer-facing surface:

1. Use Aimbroidery for the product name.
2. Require explicit configuration for every external destination.
3. Add or extend a boundary test for the new surface.
4. Preserve legacy identifiers only when a documented compatibility requirement exists.
5. Update this document and the documentation map when a decision changes.
