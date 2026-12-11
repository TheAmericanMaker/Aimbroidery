# Contributing to shop-tools

Guidelines for contributing to shop-tools — whether you're a human developer, an AI agent, or both working together.

---

## Getting Started

1. Read the [README](README.md) for an overview and [DEV-GUIDE.md](DEV-GUIDE.md) for environment setup.
2. Install dependencies and run the app: `pnpm install` then `pnpm tauri dev`.
3. Run the test suite before opening a PR: `pnpm test` and `pnpm exec tsc --noEmit`.
4. Open an issue (using the templates) to discuss substantial changes before investing significant effort.
5. Open a focused pull request against `main` and fill out the PR template.

By participating in this project, you agree to abide by our
[Code of Conduct](CODE_OF_CONDUCT.md). To report a security vulnerability,
follow [SECURITY.md](SECURITY.md) — **do not** open a public issue.

## Licensing of Contributions

This project is licensed under the **Apache License, Version 2.0** (see
[LICENSE](LICENSE)). By submitting a contribution, you agree that your
contribution is licensed under the same Apache-2.0 terms (inbound = outbound),
and you certify that you have the right to submit it under that license.

Please do **not** include secrets, license keys, credentials, or real
customer/personal data in commits, issues, or pull requests.

> **Note on scope:** This repository is the open-source desktop application.
> The hosted cloud backend (license/billing service, AI proxy, admin console,
> and its web portal frontends) is maintained separately
> and is not part of this repository, and no hosted backend is operated for
> the community release. All local and self-managed features are unrestricted.
> The hosted-service client code stays fail-closed behind
> `HOSTED_SERVICES_ENABLED` (`src/lib/featureFlags.ts`) and its surfaces are
> hidden. See `docs/HOSTED-BOUNDARY.md`; the backend's design documents are
> maintained with that service.

---

## Documentation Governance

Every piece of project knowledge has **one authoritative file**. Before writing or updating docs, check this table:

| Topic | Authoritative File | Rule |
|-------|-------------------|------|
| Phases, data model, roadmap | `PLANNING.md` | Update here first. Other docs summarize or link. |
| AI agent context | `CLAUDE.md` | Update when architecture patterns change. |
| Public overview | `README.md` | Keep current with features and setup instructions. |
| Developer setup | `DEV-GUIDE.md` | Commands, paths, troubleshooting. |
| Feature changelog | `CHANGELOG.md` | Append new entries at the top. |
| LAN setup | `docs/LAN-SETUP-GUIDE.md` | User-facing guide for PostgreSQL multi-workstation. |
| Task planner design | `docs/TASK-PLANNER-DESIGN.md` | AI-integrated daily/weekly task planner design. |
| Session manager migration | `docs/SESSION-MANAGER-MIGRATION.md` | SQL-to-SessionManager migration and branching design. |
| Pi-ai migration design | `docs/SYSTEM-DESIGN-PI-AI-MIGRATION.md` | pi-agent-core migration and provider abstraction design. |
| Launch checklist | `docs/LAUNCH-CHECKLIST.md` | Pre-launch and per-environment go-live gates. |
| Brand, hosted endpoints, publication | `docs/BRAND-NAME-REFERENCES.md` | Naming authority, compatibility identifiers, domain defaults, and publication status. |
| Hosted companion boundary | `docs/HOSTED-BOUNDARY.md` | Build flag, fail-closed rules, and settings keys for the optional hosted companion. |
| Visual brand theme | `docs/brand-theme.md` | Canonical colors, typography, spacing, and component styling. |
| Historical docs | Not exported | Retained only in private development history. |

### Rules

1. **Never duplicate phase lists.** Say "See PLANNING.md for the full roadmap" instead of copying.
2. **Update PLANNING.md first** when phases change, then update the summary in CLAUDE.md.
3. **Counts change often** (tests, repos, flags). Keep exact counts in PLANNING.md and CLAUDE.md only.
4. **One-off plans are ephemeral.** Use scratch files during implementation, then delete or archive.
5. **No new top-level markdown files** without updating the documentation map in CLAUDE.md.

---

## Code Patterns

Follow these established patterns. Do not introduce alternatives without discussion.

### Repository Pattern

All database access goes through repository modules in `src/lib/repositories/`. Pages and components never call `query()` or `execute()` directly.

```typescript
// Good
const orders = await orderRepo.getByCustomerId(customerId);

// Bad — never do this in a page component
const orders = await db.select("SELECT * FROM orders WHERE customer_id = ?", [customerId]);
```

### Community and Hosted-Service Boundary

All local and self-managed functionality belongs in the Apache-2.0 community application without invoice, seat, workstation, or feature-tier gates. Do not add local upgrade prompts or offline license checks.

Optional Huginn-operated hosted services must fail unavailable unless their required endpoint/configuration and cloud authentication are present. Model hosted availability separately with `src/lib/serviceAvailability.ts`; never use hosted-service state to hide or disable a local alternative. Local authentication and RBAC remain valid security controls.

Community builds (`VITE_ENABLE_HOSTED_SERVICES` unset) hide every hosted surface. Gate new hosted-only UI, routes, skills, or background jobs with `HOSTED_SERVICES_ENABLED` from `src/lib/featureFlags.ts`, and describe the feature to users as a roadmap item rather than as "not configured".

### RBAC

Write operations should check permissions via `src/lib/permissions.ts`:

```typescript
import { hasPermission } from '../lib/permissions';

if (hasPermission(currentUser, 'manage_orders')) { ... }

// Or use the RoleGate component
<RoleGate requiredRole="manager">
  <DeleteButton />
</RoleGate>
```

### Components

- All UI is built in-house with Tailwind CSS. Do not add external component libraries.
- Use Lucide React for icons.
- Use the existing `Toast` system for notifications (`useToast` hook).
- Status changes must use `StatusConfirm` popover for user confirmation.

### Database

- Schema and migrations live in `src/lib/database.ts`.
- `DatabaseAdapter` (`databaseAdapter.ts`) handles SQLite/PostgreSQL dialect differences.
- New tables need migrations in the `initializeDatabase` function.
- Use parameterized queries — never string-interpolate SQL.

---

## Adding a New Feature — Checklist

1. [ ] **Plan it** — Is it local/self-managed or an optional hosted service? Preserve a local path where applicable.
2. [ ] **Repository** — Add data access methods to existing or new repository in `src/lib/repositories/`
3. [ ] **Schema** — Add migration in `database.ts` if new tables needed
4. [ ] **Hosted boundary** — For hosted-only operations, require explicit configuration/authentication and fail unavailable without them
5. [ ] **UI** — Build the local feature normally with Tailwind; do not add local tier locks or upgrade prompts
6. [ ] **RBAC** — Add permission checks for write operations if multi-user
7. [ ] **Tests** — Add Vitest tests for business logic
8. [ ] **PLANNING.md** — Update phase status and notes
9. [ ] **CLAUDE.md** — Update the status summary table
10. [ ] **CHANGELOG.md** — Add entry describing the feature

---

## Testing

```bash
pnpm test             # Run full suite
pnpm test -- --watch  # Watch mode
```

- Test files are colocated with source: `foo.ts` → `foo.test.ts`
- Focus on business logic (pricing, permissions, service availability, AI skills)
- Currently 438 tests across 40 files

---

## Branch & Commit Conventions

- Feature branches: `feature/description` or `claude/description`
- Bug fixes: `fix/description`
- Commit messages: imperative mood, concise ("Add customer portal phase", not "Added...")
- Keep commits focused — one logical change per commit

---

## For AI Agents

If you're an AI model working on this codebase, follow these guidelines:

### Before You Start

1. **Read `CLAUDE.md`** for project context, tech stack, and architecture patterns
2. **Read `PLANNING.md`** for the current roadmap and phase status
3. **Check `CONTRIBUTING.md`** (this file) for code patterns and checklists

### During Development

- Follow the repository pattern — never put SQL in page components
- Use existing utilities before creating new ones (check `src/lib/` first)
- Keep all local/self-managed features unrestricted; gate only optional hosted calls on explicit configuration and authentication
- Add tests for new business logic
- Keep the UI simple — large click targets, clear labels, no clutter

### After Development

- Update `PLANNING.md` if phase status changed
- Update `CLAUDE.md` summary table if features were added
- Append to `CHANGELOG.md`
- Do not create new top-level docs without updating the documentation map

### Common Pitfalls

- **Tauri permissions caching:** After modifying `src-tauri/capabilities/default.json`, run `cargo clean` in `src-tauri/` before rebuilding
- **DatabaseAdapter:** When writing SQL, ensure it works with both SQLite and PostgreSQL syntax
- **First Rust build:** Compiles 456+ crates. Be patient (~5 min). Subsequent builds are fast.
- **Hosted-service boundary:** preserve cloud API contract names when compatibility requires them, but do not reintroduce desktop license validation or local tier gates.
