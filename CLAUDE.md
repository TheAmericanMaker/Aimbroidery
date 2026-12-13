# shop-tools — AI Agent Context

You are helping build **`shop-tools`** (internal codename), a cross-platform, offline-first desktop application for managing embroidery businesses. It replaces spreadsheets, dump folders, and generic tools with purpose-built software for tracking orders, customers, designs, embroidery files, thread details, invoicing, and production.

> **Community-source repository scope:** This repository contains the
> desktop application (`src/`, `src-tauri/`, `shared/`). The optional hosted
> companion (its backend, AI proxy, admin console, and web portals) is a separate
> proprietary component and is **not** included here; see
> `docs/HOSTED-BOUNDARY.md`.

> **Current product boundary:** All local and self-managed features are included
> in the Apache-2.0 community application without invoice, seat, workstation, or
> feature-tier limits. No hosted backend is operated for the community release:
> the hosted-service client code stays fail-closed behind `HOSTED_SERVICES_ENABLED`
> (`src/lib/featureFlags.ts`, built with `VITE_ENABLE_HOSTED_SERVICES=true`) and
> its surfaces are hidden and documented as roadmap items. Local authentication
> and RBAC remain valid.

---

## ⚠️ Brand Name Convention — Read This First

The customer-facing product name is **Aimbroidery**. The previous working name `BobbinBoss` is retired. Production service domains remain unset until owned and explicitly configured; decisions and compatibility exceptions are tracked in `docs/BRAND-NAME-REFERENCES.md`.

- **Internal** (codebase, prose, internal docs, code identifiers in *new* code): use `shop-tools`.
- **Customer-facing** (UI strings, marketing copy, email templates, help text): use `Aimbroidery`.
- **Parent company:** Huginn Industries (`huginnindustries.com`) — stable.
- **Do not introduce new occurrences of `BobbinBoss` in any new code or docs.**

If you are about to write or change a string that names the product, decide first whether it is internal or customer-facing, then use the appropriate value above. When in doubt, ask.

---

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

---

## Who This Is For

**Product type:** Apache-2.0 desktop application being prepared for public release. It stores business-critical shop data locally and talks to third-party AI, search, email, and storage providers with the shop's own credentials. Treat every feature as customer-facing, every credential as sensitive, and every network call as one the shop has to trust; when in doubt, fail closed.

**Target market:** Small-to-mid-size embroidery and decorated-apparel shops (1–20 users). Solo operators through multi-machine production floors. Replaces spreadsheets, generic tools, and manual processes with purpose-built industry software.

**Primary user persona:** Shop operator with moderate tech comfort, running multi-head industrial embroidery machines. 15–50 orders/week, mix of repeat and new customers.

**Origin:** Started as a real-world tool for a working embroidery shop, built with web-dev experience and refined through hands-on user feedback. The community edition is the product; a hosted companion (cloud backend, billing) is designed but deferred.

---

## Tech Stack

| Layer | Choice |
|-------|--------|
| **Desktop shell** | Tauri v2 (Rust backend handles SMTP/IMAP email, cloud backup encryption, web search/scraping, file I/O, and DB access) |
| **Frontend** | React 19 + TypeScript |
| **Styling** | Tailwind CSS v4 (utility-first, CSS custom properties for theming) |
| **Database** | SQLite (default) or PostgreSQL (multi-workstation) via `tauri-plugin-sql` with DatabaseAdapter abstraction |
| **File storage** | Managed local directory in AppData with SHA-256 dedup |
| **Icons** | Lucide React |
| **Build** | Vite |
| **QR codes** | `qrcode` npm package |

All components are built in-house — no external component library (no MUI, Chakra, etc.).

---

## Project Status

> **Full roadmap with phase details is in `PLANNING.md`.** This section is a summary only.

| Phase | Status | Summary |
|-------|--------|---------|
| Phases 1-4 | Done | Core app (customers, designs, orders, invoicing, production, inventory, all QoL) |
| Phase 0: Foundation | Done | Repository pattern, Zustand store, database abstraction |
| Phase 5: Auth & Multi-User | Done | Local auth, 3-role RBAC, user management, audit trail |
| Phase 6: AI Assistant | Done | Ollama/Anthropic/OpenAI, context-aware chat, conversation storage |
| Open-source service boundary | Done | Local/self-managed features unrestricted; hosted services use explicit auth/config |
| Phase 8: Multi-Workstation LAN | Done | DatabaseAdapter, PostgreSQL backend, connection UI, data migration, session mgmt |
| Phase 9: Production Hardening | Done | Onboarding wizard, toast system, error boundary |
| Phase 10: Bug Fixes & Polish | Done | Batch stock input, status history tracking, CSV export fix |
| Phase 11: AI Enhancement | Done | Tool calling, 28 AI skills (read + write + analysis), multi-round orchestration |
| Phase 13: AI Write Actions | Done | 5 write skills with confirmation flow, RBAC-aware |
| Phase 14: Multi-Format Stitch Files | Done | PES/JEF/EXP parsers with SVG preview, auto-detect from header |
| Phase 15: Built-in SMTP Email | Done | Rust lettre backend, SMTP settings UI, send with attachments |
| Phase 16: Cloud Backup | Done | S3-compatible upload, AES-256 encryption, scheduled backups, restore |
| Phase 17: Production Analytics | Done | Throughput, turnaround, machine utilization, rush analysis |
| Phase 18: Automation + Mailbox | Done | Rule engine (triggers/actions), full IMAP mailbox, compose/reply |
| Customer Finder AI | Done | Prospect discovery, lead scoring, outreach drafting, 4 AI skills |
| Calendar | Done | Month/week/day views for production scheduling |
| AI Task Planner | Done | Daily/weekly task planner, 4 AI skills, background runner, dependency blocking, recurrence |
| Phase 19: Customer Portal | In Progress | Embedded axum HTTP server, token-based access, order/proof/invoice pages, mobile dashboard |
| Bring-your-own AI providers | Done | Provider picker (Ollama, Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, Mistral, OpenAI-compatible) backed by the pi-ai registry; keys encrypted locally |

**Launch target:** Single-user through 20-user mid-size shop. 438 tests across 40 files. 50 database tables.

---

## Community and Hosted-Service Model

- The community application includes all local and self-managed functionality.
- SQLite and self-managed PostgreSQL/LAN deployments have no local user, seat, workstation, invoice, or feature limits.
- Huginn Industries may charge for hosted services, official support/distribution, and managed deployments.
- Hosted availability is determined by explicit endpoint/configuration and cloud JWT authentication, never by local feature tiers.
- Legacy offline license validation and local upgrade prompts have been removed.
- No hosted backend is operated today. Community builds hide every hosted surface (cloud account, hosted AI, usage budgets, cloud portal sync, QuickBooks OAuth); gate any new hosted-only UI with `HOSTED_SERVICES_ENABLED` and describe it to users as a roadmap item.

---

## Data Model (Core Entities)

```
Customer --< Order --< OrderLineItem >-- Design --< Image
   |            |                          |
   |            |                    DesignVersion --< DesignFile
   |            |                          |    |
   |            |                          |   DesignApproval
   |            |                          |
   |            |--< SewOut --< Image  ThreadProfile --< ThreadColor
   |            |                                          |
   |            v                                    ThreadSpool (inventory)
   |         Invoice
   |
   +-- DesignApproval
```

**Key entities:** Customer, Order, OrderLineItem, Design, DesignVersion, DesignFile, ThreadProfile, ThreadColor, ThreadSpool, DesignApproval, SewOut, Image, Invoice, PricingTemplate, EmailTemplate, StatusChange, User, Settings (key-value store)

---

## Commands

```bash
# Desktop app
pnpm install          # Install dependencies
pnpm tauri dev        # Run in development mode
pnpm tauri build      # Build production installer (.msi + .exe)
pnpm dev              # Run frontend only (browser, no Tauri shell)
pnpm test             # Run Vitest test suite
pnpm test -- --watch  # Run tests in watch mode

# Optional: build with the hosted-service surfaces visible (companion deployments only)
VITE_ENABLE_HOSTED_SERVICES=true pnpm tauri build
```

First Rust build compiles 456+ crates (takes several minutes). Subsequent builds are fast.

---

## Key Architecture Patterns

- **Repository pattern:** All SQL lives in `src/lib/repositories/` (21 modules). Pages never call `query()`/`execute()` directly. Use `orderRepo.getAll()` etc.
- **Customer portal:** Embedded axum HTTP server in `portal.rs`. Token-based access (no login). Customer pages: order status, proof approval, invoice view. Owner mobile dashboard. Settings UI in `PortalSettings.tsx`.
- **DatabaseAdapter:** `databaseAdapter.ts` translates SQL between SQLite and PostgreSQL dialects transparently.
- **Feature flags:** `featureFlags.ts` exposes `HOSTED_SERVICES_ENABLED` (off in community builds). Every hosted-only surface — Settings sections, routes, badges, the QuickBooks skill, background sync — checks it; local features never do.
- **Service availability:** `serviceAvailability.ts` models optional hosted-service availability separately from local functionality and defaults unavailable unless explicitly enabled.
- **Hosted authentication:** `cloudAuthClient.ts` manages hosted account activation and cloud JWTs. It does not gate local features.
- **Auth/RBAC:** `auth.ts` (bcrypt), `permissions.ts` (18 actions, 3 roles: owner > manager > operator). `RoleGate` for UI gating.
- **State:** Zustand store (`store.ts`) — auth, current user, online status, AI budget, and UI state.
- **AI system:** `src/lib/ai/providerCatalog.ts` defines the bring-your-own providers (Ollama, Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, Mistral, OpenAI-compatible) and `providerConfig.ts` is the single load/save/resolve path used by Settings, `agentFactory.ts`, and `connectionTest.ts`. 29 skills (read + write + analysis; the QuickBooks sync skill is hosted-only). Tool-calling via pi-agent-core. Write skills require confirmation. Session storage uses JSONL files (feature-flagged via `ai_use_session_manager`) with tree-structured entries for branching support.
- **Task runner:** Background interval processor (`taskRunner.ts`) executes AI-assigned tasks from the planner. Read-only skills auto-execute; write skills pause for user confirmation.
- **Email:** SMTP via Rust `lettre` (`smtp.rs`) + IMAP via `async-imap` (`imap.rs`). TypeScript orchestration in `mailbox.ts`.
- **Cloud backup:** AES-256 encrypted SQLite snapshots to S3-compatible storage via Rust (`cloud_backup.rs`).
- **Hosted companion (not operated):** the proprietary backend (see `docs/HOSTED-BOUNDARY.md`) is not part of this repository and is not running; desktop code that talks to it is hidden behind `HOSTED_SERVICES_ENABLED`.
- **Shared types:** `shared/types/` — API contracts for the hosted companion. Types only, no runtime code.
- **Testing:** Vitest, 438 tests across 40 files. Colocated `*.test.ts` files.
- **Theming:** CSS custom properties, light/dark/system. Print forces light.
- **Status changes:** Confirmation popover + audit log to `status_changes` table.
- **Keyboard shortcuts:** Two-key chord system (`g+o` = Orders, `n+o` = New Order). Disabled in inputs.

---

## File Structure

```
src/
├── components/          # Shared UI (Layout, SearchModal, AIChat, etc.)
├── lib/                 # Business logic and utilities
│   ├── database.ts          # SQLite schema & migrations
│   ├── databaseAdapter.ts   # SQLite/PostgreSQL abstraction
│   ├── repositories/        # Data access layer (20 modules)
│   ├── ai/                  # Provider catalog/config + 29 skills + session storage
│   │   ├── agentFactory.ts      # Agent creation, provider resolution, write interception
│   │   ├── skillRouter.ts       # Keyword-based tool subsetting (30→~8-12 per request)
│   │   ├── toolAdapter.ts       # SkillDefinition → pi-agent-core AgentTool bridge
│   │   ├── context.ts           # System prompt builders (general, design, order)
│   │   ├── sessionBridge.ts     # JSONL session storage, export, branching
│   │   ├── providerCatalog.ts   # Bring-your-own provider definitions (keys, models, protocols)
│   │   ├── providerConfig.ts    # Load/save/resolve the selected provider
│   │   ├── budgetSync.ts       # Desktop-side AI budget polling (hosted companion only)
│   │   ├── skills/              # 30 skill definitions (one file each + registry)
│   ├── taskRunner.ts        # Background AI task processor
│   ├── stitchFiles/         # Embroidery file parsers (DST/PES/JEF/EXP)
│   ├── featureFlags.ts      # HOSTED_SERVICES_ENABLED build-time switch
│   ├── serviceAvailability.ts # Explicit hosted-service availability (hosted companion)
│   ├── cloudAuthClient.ts   # Hosted account activation + cloud JWT (hosted companion)
│   ├── auth.ts / permissions.ts  # Auth & RBAC
│   ├── qbSync.ts            # QuickBooks sync helpers (qbFetch, single-entity sync, auto-sync timer)
│   ├── qbExport.ts          # CSV/IIF export generators for accounting software
│   └── ...                  # Pricing, email, backup, theming, etc.
├── pages/               # Route page components (Dashboard, Orders, etc.)
└── hooks/               # Custom React hooks

src-tauri/src/           # Rust backend
├── lib.rs               # Tauri command registration (generate_handler! macro)
├── portal.rs            # Customer portal HTTP server (axum)
├── smtp.rs              # SMTP email (lettre)
├── imap.rs              # IMAP mailbox (async-imap)
├── cloud_backup.rs      # S3 + AES-256
├── ollama_proxy.rs      # HTTP proxy for local services (bypasses CORS)
└── web_search.rs        # Search APIs + Crawl4AI

# server/ (hosted companion) is a separate private repository and is not operated
# for the community release; nothing in this checkout builds or requires it.

shared/                  # Shared types (desktop + server)
└── types/
    └── index.ts             # API contracts (interfaces only, no runtime code)

tools/                   # Standalone utilities
└── folders-to-csv.py    # Customer folder import tool

docs/                    # Active documentation
├── HOSTED-BOUNDARY.md   # Optional hosted companion boundary
└── LAN-SETUP-GUIDE.md   # Multi-workstation setup
```

---

## Agent Quick-Start Guide

> **Read this first if you're a new agent dropping into the codebase.** The sections above cover *what* the project is. This section covers *how to work in it* without breaking things.

### Build & Run Cheat Sheet

```bash
pnpm install              # First time only
pnpm tauri dev            # Full app (frontend + Rust backend)
pnpm dev                  # Frontend only, no Tauri shell (for UI-only work)
pnpm test                 # Vitest suite — run before declaring anything "done"
pnpm tauri build          # Production .msi + .exe (takes minutes on first Rust compile)
```

**After modifying `src-tauri/capabilities/default.json`:** You must run `cargo clean` inside `src-tauri/` before rebuilding, or Tauri will silently use stale permissions.

**After adding a new Tauri command in Rust:** Register it in the `generate_handler![]` macro in `src-tauri/src/lib.rs` AND add the invoke permission to `src-tauri/capabilities/default.json`.

### Where Things Live (Decision Tree)

- **Need to change what's displayed on a page?** → `src/pages/` (one file per route)
- **Need to change how data is fetched or saved?** → `src/lib/repositories/` (one per entity)
- **Need to add or change an AI skill?** → `src/lib/ai/skills/` (one per skill, register in `skills/index.ts`)
- **Need to change AI tool selection or routing?** → `src/lib/ai/skillRouter.ts` (keyword categories) and `src/lib/ai/agentFactory.ts` (agent creation)
- **Need to change what the AI "knows" in its system prompt?** → `src/lib/ai/context.ts`
- **Need to add a Rust-side feature (email, file I/O, HTTP)?** → `src-tauri/src/` and register in `lib.rs`
- **Need an optional hosted service?** → model explicit configuration/authentication in `src/lib/serviceAvailability.ts`; keep local alternatives unrestricted
- **Need to change database schema?** → `src/lib/database.ts` (migration at bottom of file)

### Common Pitfalls That Waste Time

1. **TypeScript `noUnusedLocals` is on.** Underscore-prefixed names (`_foo`) only suppress unused-parameter warnings, NOT unused function or variable warnings. If you add a function and later decide not to use it, you must remove it entirely.

2. **React 19 changed `useRef`.** `useRef<T>()` without an initial value returns a readonly ref. For mutable refs (timers, abort controllers), use `useRef<T | undefined>(undefined)`.

3. **Ollama CORS in production builds.** The Tauri webview origin is `https://tauri.localhost`, which Ollama rejects. All local HTTP calls go through the Rust proxy in `ollama_proxy.rs` via the global fetch patch in `ollamaFetchPatch.ts`. Never add direct `fetch("http://localhost:11434/...")` calls in frontend code.

4. **Don't bypass the repository pattern.** It's tempting to write a quick `execute("SELECT ...")` in a page component. Don't. Every query goes through `src/lib/repositories/`. The `DatabaseAdapter` handles SQLite/PostgreSQL dialect differences transparently.

5. **Don't import external component libraries.** All UI is hand-rolled with Tailwind. No MUI, Chakra, shadcn, etc. Lucide React is the icon library.

6. **The AI system has layered token management.** System prompt → `buildToolAwareContext()` adds skill descriptions → `skillRouter.ts` filters skills per-message → `agentFactory.ts` assembles the Agent → `transformContext` truncates old messages if over budget. Understand this pipeline before touching AI behavior.

7. **Write skills need confirmation flow.** Any AI skill that modifies data must set `requiresConfirmation: true` and implement `buildAction()` and `executeConfirmed()`. The agent's `beforeToolCall` hook intercepts these and pauses for user approval. Read existing write skills (`createOrder.ts`, `adjustInventory.ts`) before creating new ones.

8. **Session storage is JSONL, not SQL.** AI conversations use the session manager (feature-flagged via `ai_use_session_manager`). Sessions are append-only JSONL files in AppData, with tree-structured entries for branching. The legacy SQL path still exists but is being phased out.

### How the AI Request Flow Works

```
User types message
  → AIChat.tsx handleSend()
    → getOrCreateAgent(userMessage)        # lazy — reuses existing agent for conversation
      → skillRouter.ts routeSkills()       # keyword filter: 29 skills → ~8-12
      → agentFactory.ts createBBAgent()    # builds Agent with filtered tools + system prompt
    → agent.prompt(userMessage)            # pi-agent-core handles streaming + tool calls
      → toolAdapter.ts wraps skill execute # converts SkillDefinition → AgentTool
      → beforeToolCall intercepts writes   # blocks write skills, queues PendingAction
    → agent events stream to UI            # text chunks, tool calls, errors
```

### UI Conventions

- **Local navigation and features are unrestricted.** Do not add tier locks or upgrade prompts. Hosted actions may show connection/setup guidance when their explicit configuration or authentication is missing.
- **Status changes use a confirmation popover** and log to the `status_changes` table for audit trails.
- **Keyboard shortcuts use two-key chords** (`g+o` = go to Orders, `n+o` = new Order). They're disabled when focus is in an input field.
- **Theming is CSS custom properties** — light/dark/system. Print views force light mode.
- **Toast notifications** for success/error feedback. Use the toast system in `components/`, not `window.alert()`.

### Testing

Tests are colocated (`*.test.ts` next to the source file). Run `pnpm test` to execute the full Vitest suite. Focus areas: business logic in `lib/`, pricing calculations, permission checks, repository methods. Page components are not currently unit-tested — manual testing in `pnpm tauri dev` is the norm for UI changes.

---

## Development Rules

1. **Offline-first always** — Local and self-managed workflows must not require a Huginn-hosted service; explicitly networked integrations may require their configured provider
2. **Data safety above all** — Never delete data, always back up, hash files
3. **Simple UI** — Clean, uncluttered, large click targets, clear labels
4. **Repository pattern** — All database access through repository modules, never raw SQL in pages
5. **Preserve the service boundary** — Local/self-managed features stay unrestricted; hosted calls require explicit configuration/authentication
6. **Test new logic** — Add Vitest tests for business logic, pricing, permissions
7. **Tauri gotcha:** After modifying `src-tauri/capabilities/default.json`, run `cargo clean` in `src-tauri/` before rebuilding

## What NOT to Do

- Do not duplicate phase lists — say "See PLANNING.md" instead
- Do not create new top-level markdown files without updating this documentation map
- Do not add external component libraries (MUI, Chakra, etc.) — all UI is built in-house
- Do not put raw SQL in page components — use repository methods
- Do not persist one-off implementation plans as permanent docs — use scratch files, then delete
- Do not revive frozen private historical records as active public documentation

---

## Important Context

### Product Status
- **Open-source desktop app in release prep** — real shops will run their business on it, so data safety and credential handling matter as much as in a commercial product.
- **No hosted backend is operated.** The optional hosted companion is a separate private component; the community release ships without it (see `docs/HOSTED-BOUNDARY.md`).
- Two rounds of user testing completed (Phases 1-4) with the original shop user
- Primary platform is Windows (Tauri provides cross-platform)

### Security Posture
- Shop credentials (AI API keys, the web search API key, SMTP/IMAP passwords, S3 keys, backup passphrases) are encrypted at rest with AES-256-GCM (`localEncryption.ts`, `credentialVault.ts`); never log or export them in plaintext.
- Outbound requests go only to providers the shop configured: AI keys are sent to the selected provider, search keys to the selected search API, and the built-in Ollama proxy only forwards to localhost endpoints.
- The LAN portal (`portal.rs`) serves token-scoped customer pages; tokens are unique per order/proof/invoice and the owner dashboard token can be rotated.
- The updater verifies signed artifacts against the public key in `tauri.conf.json`; releases must be tagged and built through the release workflow.
- Hosted-companion client code is fail-closed and hidden unless the app is built with `VITE_ENABLE_HOSTED_SERVICES=true` and an endpoint is configured.
- **Agents: always consider security implications when adding network calls, changing credential handling, or touching auth flows. When in doubt, fail closed.**

### Domain Context
- User runs digitizing software alongside this app — low memory usage matters
- Thread inventory tracks physical spools on a wall rack (hundreds of spools)
- Orders commonly have multiple placements (left chest + back) via OrderLineItems
- Design approval involves back-and-forth with customers plus physical sew-outs
- Michigan sales tax: 6% (default in settings)
- Machine: 15 needles per head (configurable)

---

## GitHub Repository

`TheAmericanMaker/Aimbroidery`
