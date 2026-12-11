# shop-tools — Agent Instructions

**The canonical agent context for this repository is [`CLAUDE.md`](CLAUDE.md).** Read it in full before making changes; it applies to every coding agent (Codex, Claude Code, Cursor, and others). This file only repeats the essentials so that tools which read `AGENTS.md` by convention start in the right place. When the two disagree, `CLAUDE.md` wins; update it rather than this file.

> **Product boundary:** All local and self-managed features are included in the
> Apache-2.0 community application without invoice, seat, workstation, or
> feature-tier limits. Optional hosted services stay fail-closed behind
> `HOSTED_SERVICES_ENABLED` and need explicit build configuration plus an
> authenticated endpoint; their backend is a separate proprietary component that
> is not in this repository (see `docs/HOSTED-BOUNDARY.md`).

> **Naming:** the customer-facing product is **Aimbroidery**; the internal
> codename is `shop-tools`; do not introduce new `BobbinBoss` strings. Decisions
> and compatibility exceptions are tracked in `docs/BRAND-NAME-REFERENCES.md`.

## Documentation Map

> **Before creating or editing docs, check this table.** Each topic has one authoritative file. Do not duplicate information across files.

| Topic | Authoritative File | Notes |
|-------|-------------------|-------|
| Phases, data model, roadmap | `PLANNING.md` | Single source of truth. Never duplicate phase lists elsewhere. |
| Contribution guidelines | `CONTRIBUTING.md` | Code patterns, doc governance, feature checklist |
| Public-facing overview | `README.md` | What Aimbroidery is, how to run it |
| Developer setup | `DEV-GUIDE.md` | Commands, paths, troubleshooting |
| Feature changelog | `CHANGELOG.md` | Append-only log of shipped features |
| LAN setup guide | `docs/LAN-SETUP-GUIDE.md` | User-facing PostgreSQL multi-workstation setup |
| Task planner design | `docs/TASK-PLANNER-DESIGN.md` | AI-integrated daily/weekly task planner feature design |
| Session manager migration | `docs/SESSION-MANAGER-MIGRATION.md` | SQL→SessionManager migration, compaction, branching, settings fixes |
| Pi-ai migration design | `docs/SYSTEM-DESIGN-PI-AI-MIGRATION.md` | Architecture for pi-agent-core migration, provider abstraction, 6-phase rollout |
| Launch checklist | `docs/LAUNCH-CHECKLIST.md` | Single-source pre-launch / per-environment go-live gate |
| Brand, hosted endpoints, publication | `docs/BRAND-NAME-REFERENCES.md` | Naming authority, compatibility identifiers, domain defaults, public-repository cutover |
| Hosted companion boundary | `docs/HOSTED-BOUNDARY.md` | What the optional hosted companion is, the build flag, fail-closed rules, settings keys |
| Visual brand theme | `docs/brand-theme.md` | Canonical colors, typography, spacing, and component styling |
| Historical docs | Not exported | Retained only in private development history |
