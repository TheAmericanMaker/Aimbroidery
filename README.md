# Aimbroidery

A cross-platform, offline-first desktop application for embroidery shops. Aimbroidery brings customers, designs, stitch files, quotes, orders, invoices, production, inventory, email, scheduling, and AI-assisted workflows into one purpose-built tool.

**Website:** https://theamericanmaker.github.io/Aimbroidery/ · **Download:** [latest release](https://github.com/TheAmericanMaker/Aimbroidery/releases/latest)

The application is customer-facing as **Aimbroidery**; `shop-tools` is the internal project and package name.

> **Contributing?** See [CONTRIBUTING.md](CONTRIBUTING.md) for code patterns, documentation rules, and feature checklists.
> **AI agent?** See [CLAUDE.md](CLAUDE.md) for project context. Full roadmap in [PLANNING.md](PLANNING.md).

## Features

### Core Workflow
- **Customer management** — Add, edit, search customers with contact info and notes
- **Design library** — Version tracking, stitch file management (DST/PES/JEF/EXP), thread color profiles with needle-position assignments
- **Order tracking** — Full order lifecycle from quote through delivery, garment sourcing details, multi-design line items, rush flags
- **Design approvals** — Track proof send/response cycles, customer feedback, revision requests
- **Sew-out tracking** — Log test samples with pass/fail results, link to specific files and thread profiles

### Invoicing & Financial
- **Invoice generation** — Create from orders with auto-populated line items
- **Print/PDF export** — Print-friendly invoice layout with business logo
- **Payment tracking** — Mark paid, track payment method
- **Late payment fees** — Configurable payment terms (15-day default) with monthly late fees
- **Card processing fee** — Percentage-based processing fee shown as invoice line item
- **Reporting** — Revenue by period, orders by customer, design popularity

### Production
- **Production queue** — Kanban-style board with drag-and-drop status transitions, rush/overdue indicators
- **Machine assignment** — Configurable machine names, shown on kanban cards and job sheets
- **Print job sheets** — One-page printable with garment details, thread charts, QR code for scanner lookup
- **Repeat orders** — "Reorder" button pre-fills new order with all details from a previous one

### Inventory
- **Thread inventory** — Track spool stock by brand, color code, quantity, cost
- **Low stock alerts** — Configurable minimum thresholds with dashboard warnings
- **Thread usage linking** — Availability indicators (green/yellow/red) on order line items
- **Approximate Pantone® TCX matches (screen approximations, not official Pantone values)** — Enter a TCX code to suggest a display swatch.
- **Pick from inventory** — Thread profile editor pulls colors directly from stock with search and availability indicators

### Polish & Quality of Life
- **Image attachments** — Attach photos to designs and sew-outs with thumbnail display throughout the app
- **Dark mode** — Light, dark, and system theme modes
- **Keyboard shortcuts** — Two-key chord navigation (`g+o` to go, `n+o` to create new), `?` for help, `Ctrl+K` for search
- **Pricing calculator** — Configurable templates with stitch thresholds, hat vs. regular pricing, add-on surcharges (puff, specialty garments, tag lines, individual names, re-bagging, special thread). Integrated into order form
- **Applique support** — Decoration type field (embroidery/applique/both) with applique-specific pricing (letter/number/nameplate rates, per-color pricing, digitizing surcharge)
- **QR codes on job sheets** — Scannable by USB barcode readers for instant order lookup
- **Design file preview** — DST/PES/JEF/EXP stitch files render as SVG thumbnails showing stitch paths with color changes
- **Thread color auto-lookup** — Isacord and Madeira lookups populate swatches from brand and code; the Pantone® TCX lookup suggests approximate screen colors.
- **Email integration** — Send design proofs and order status notifications via built-in SMTP or your email client with configurable email templates
- **Email mailbox** — Full IMAP mailbox: view, read, compose, reply, delete emails from any provider (Gmail, Outlook, Yahoo, custom). Attachment send/receive. Three-panel UI with folder navigation
- **Auto-backup** — Configurable daily/weekly SQLite backup with auto-pruning
- **Cloud backup** — Encrypted (AES-256) off-site backup to S3-compatible storage (AWS S3, Backblaze B2, Wasabi) with scheduled uploads and restore
- **Data import/export** — CSV import wizard for customers and orders with column mapping; CSV export for data portability
- **Business logo** — Upload your logo for display on invoices and quotes
- **User guide** — In-app searchable help page covering workflows, features, and keyboard shortcuts
- **Debug console** — Real-time debug console showing full AI request/response content, Customer Finder activity, skill execution, and tool loop orchestration. Resizable panel with drag handle. Filterable by category and level, searchable, with JSON export via native save dialog
- **15-needle machine config** — Configurable needles-per-head in Settings (default: 15)
- **Loading states** — Spinner indicators on all data-fetching pages prevent blank flashes during load
- **Accessibility** — WCAG 2.1 AA focus-visible rings on all interactive elements, aria-labels on icon-only buttons
- **Customizable toolbar** — Drag-to-reorder sidebar navigation items, pin/unpin to show or hide
- **Settings accordion** — 16 collapsible settings sections with expand/collapse all, replacing the previous long-scroll layout
- **Bulk customer import script** — `tools/folders-to-csv.py` converts a folder of customer directories into a CSV for the import wizard

### Multi-Workstation LAN
- **PostgreSQL backend** — Switch from SQLite to PostgreSQL for shared multi-user access over the shop's local network
- **DatabaseAdapter abstraction** — Transparent SQL dialect translation; repositories work unchanged on either backend
- **Connection configuration** — Settings UI for local/network toggle with PostgreSQL host/port/credentials and test connection
- **Data migration** — One-click SQLite → PostgreSQL migration with per-table progress
- **Session management** — Workstation heartbeat tracking and stale-session cleanup for presence; there is no local seat or workstation limit

### Production Analytics & Automation
- **Production analytics** — Dashboard with throughput charts, turnaround time, machine utilization, rush analysis, on-time delivery tracking, and bottleneck identification
- **Automation rules** — Trigger/condition/action rule builder: "When order completes, email customer." Triggers include status changes, low inventory, overdue orders, design approvals
- **Purchase orders** — Track thread/supply purchase orders through draft/ordered/partial/received lifecycle
- **Inventory log** — Full transaction history for all stock changes (production usage, received, adjustments, waste, returns)
- **Soft delete / Trash** — Deleted items go to trash with recovery option and configurable auto-purge

### Open Source & Onboarding
- **Unrestricted community app** — All local and self-managed features are included without invoice, seat, workstation, or feature-tier limits
- **No account required** — Nothing in the app needs an online account or license key. Optional Huginn-operated hosted services (managed AI without your own key, an internet-facing customer portal, live QuickBooks Online sync) are roadmap items and are not part of this release
- **Onboarding wizard** — First-run setup wizard for business info, machines, and invoicing preferences
- **Error boundary** — App-wide error recovery screen for unhandled rendering errors
- **Toast notifications** — Global toast system (success/error/warning/info) with auto-dismiss

### Auth & Multi-User
- **User accounts** — Local authentication with bcrypt password hashing, three roles (owner/manager/operator)
- **First-run owner setup** — Local accounts and role-based access are available in every installation; new installs require explicit owner credentials, with optional trusted-workstation sign-in
- **Role-based access control** — 18 granular permissions with cascading roles. Owner has full access, Manager can't manage users/settings, Operator is production-focused
- **User management** — Add, edit, and deactivate users from Settings (owner only)
- **Audit trail** — `created_by` tracking on orders, invoices, designs, and status changes

### AI Assistant
- **Bring your own AI** — Run free local models with Ollama, or paste an API key from your own Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, or Mistral account — or point at any OpenAI-compatible endpoint (LM Studio, vLLM, DeepSeek, Together, …). Model lists come from the `pi-ai` registry and any model id can be typed; keys are encrypted on your machine
- **Context-aware chat** — AI button on design and order detail pages opens chat pre-loaded with relevant data
- **Standalone chat page** — General embroidery knowledge assistant (thread colors, stitch optimization, pricing)
- **29 built-in skills** — Look up shop data, analyze pricing and production, forecast inventory, manage tasks, create business records, and find prospects
- **Confirmed write actions** — Data-changing skills pause for approval and respect the current user's RBAC permissions
- **Agentic tool use** — The assistant selects a focused tool set and can chain multiple operations to answer complex requests
- **Persistent sessions** — JSONL-backed conversation history supports compaction, export, and branching

### Customer Finder
- **Prospect discovery** — AI-powered search for potential B2B customers (event companies, sports leagues, schools, businesses) in a target area. Three search providers: Serper.dev (recommended, cheapest), SerpAPI, or Google Custom Search
- **Smart website scraping** — Fetches prospect websites, discovers contact/staff pages from homepage links, strips navigation boilerplate, and extracts structured contact info (emails, phone numbers) for AI analysis. Optional Crawl4AI self-hosted scraping returns clean markdown with JS rendering
- **Lead scoring** — Prospects scored by relevance with enrichment from official site lookup and calendar feed scraping for upcoming events
- **Outreach drafting** — AI-generated personalized outreach emails based on prospect details and upcoming events
- **AI integration** — 4 dedicated skills (search, lookup, find contact, draft outreach) accessible from the AI chat

### Calendar
- **Production calendar** — Month, week, and day views for tracking production deadlines and order due dates
- **Event management** — Create and manage calendar events linked to orders and production milestones

### Planning, Portal & Integrations
- **AI task planner** — Daily and weekly planning, dependencies, recurrence, AI assignment, and background task execution
- **Customer portal** — Embedded portal server for order status, proof approval, invoice access, and an owner mobile dashboard
- **Accounting export** — CSV and IIF export for QuickBooks Desktop and other accounting software (live QuickBooks Online sync is a roadmap item)

PANTONE® is a registered trademark of Pantone LLC. Aimbroidery is not affiliated with or endorsed by Pantone.

## How It Was Built

James Sesler designed, specified, and reviewed Aimbroidery, and is responsible for its testing and releases. He built it at his mother’s request for her embroidery shop, where it’s used daily. AI coding agents wrote much of the implementation. Changes are checked with TypeScript, Vitest, Rust checks, Clippy, and Rust tests; release builds run for Linux, macOS, and Windows.

## Who Is This For?

| Shop Size | Deployment | What You Get |
|-----------|------------|-------------|
| **Solo operator** | Local SQLite | The complete community application with offline workflows |
| **Small or growing team** | Self-managed PostgreSQL over LAN | The same complete feature set with shared data and local RBAC |

Aimbroidery's assistant works with live shop data through explicit tools. It can look up records, run analyses, and prepare changes instead of limiting the interaction to generic chat. Write operations remain reviewable and require confirmation.

## Tech Stack

| Layer | Choice |
|-------|--------|
| **Desktop** | Tauri v2 (Rust) |
| **Frontend** | React 19 + TypeScript |
| **Styling** | Tailwind CSS v4 |
| **Database** | SQLite (single-user) or PostgreSQL (multi-workstation) via tauri-plugin-sql + DatabaseAdapter |
| **AI runtime** | pi-agent-core + pi-ai — Ollama, Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, Mistral, or any OpenAI-compatible endpoint |
| **Icons** | Lucide React |
| **Build** | Vite |

## Download and Install

Installers for Windows, macOS, and Linux are published on the
[Releases page](https://github.com/TheAmericanMaker/Aimbroidery/releases). Pick the
file for your platform: `.msi` or `.exe` (Windows), `.dmg` (macOS), or `.deb`,
`.rpm`, or `.AppImage` (Linux).

> **Early access: installers are not yet code-signed by Windows or Apple.**
> - **Windows:** SmartScreen may show "Windows protected your PC". Choose
>   **More info → Run anyway**.
> - **macOS:** Gatekeeper may say the app "cannot be opened". Right-click the app
>   in Applications, choose **Open**, then confirm. On recent macOS versions, use
>   **System Settings → Privacy & Security → Open Anyway**.
>
> Updates delivered by the in-app updater are separately signed, and the app
> verifies them against the public key built into it before installing.

On first launch you create the owner account (a 12+ character password). Your
data stays on your machine, or on your own PostgreSQL server if you set up
[multi-workstation LAN mode](docs/LAN-SETUP-GUIDE.md).

**Privacy:** Aimbroidery has no telemetry or analytics. By default, the only
outbound request it makes is a once-a-day update check to github.com; you can
turn it off in Settings. AI, email, web search, and cloud backup connect only to
the providers you configure.

**Compatibility identifiers:** Some internal identifiers keep the project's old
working name so existing installs keep their data and updates: the app
identifier `com.huginnindustries.bobbinboss`, legacy `ai_bobbinboss_*` settings
that are still read, and the `bobbinboss/` prefix in S3 backups. They are
deliberate; see [docs/BRAND-NAME-REFERENCES.md](docs/BRAND-NAME-REFERENCES.md).

## Development

### Prerequisites

- [Node.js](https://nodejs.org/) 22 LTS (Vite 7 needs `^20.19` or `>=22.12`)
- [pnpm](https://pnpm.io/) 11
- [Rust](https://www.rust-lang.org/tools/install)
- Tauri v2 system dependencies: https://tauri.app/start/prerequisites/

### Setup

```bash
pnpm install
```

For platform-specific prerequisites and troubleshooting, see [DEV-GUIDE.md](DEV-GUIDE.md).

### Run in development

```bash
pnpm tauri dev
```

### Build for production

```bash
pnpm tauri build --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

Official releases also produce signed updater bundles, which needs the project's
updater signing key. Without it, a plain `pnpm tauri build` still writes the
installers but then exits with an error; the `--config` override above skips
the updater artifacts.

### Test and validate

```bash
pnpm exec tsc --noEmit
pnpm test
pnpm build
pnpm audit --audit-level high
pnpm notices:check   # needs cargo-about 0.9.1
cd src-tauri && cargo check --all-targets && cargo clippy -- -D warnings && cargo fmt --check && cargo test
```

> **Note:** This repository is the open-source desktop application. The hosted
> cloud backend — the license/billing service, AI proxy, admin console, and
> its web portal frontends — is a separate,
> proprietary component and is **not** included here, and no hosted backend is
> operated for this release: the desktop app is fully functional offline and
> never requires an online account. The hosted-service client code is kept
> behind a build-time switch (see [DEV-GUIDE.md](DEV-GUIDE.md#hosted-companion-boundary)).

### Linux display troubleshooting

Aimbroidery automatically uses an XWayland compatibility path on Wayland
sessions running the proprietary NVIDIA driver. This avoids a WebKitGTK issue
that can produce an empty or ghosting window, GBM buffer errors, or this startup
failure:

```text
Error 71 (Protocol error) dispatching to Wayland display
```

If the automatic fallback does not work, launch the installed application with:

```bash
GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1 shop-tools
```

When reporting a Linux display problem, include your distribution, desktop
environment, session type, GPU and driver, WebKitGTK version, package format,
and terminal output. The bug-report template lists commands that collect these
details. Do not include license keys or customer data.

## Project Structure

```
├── src/                    # React frontend
│   ├── components/         # Shared UI components
│   │   ├── Layout.tsx          # App shell (sidebar, navigation, keyboard shortcuts)
│   │   ├── SearchModal.tsx     # Global search (Ctrl+K)
│   │   ├── ImageUploader.tsx   # Image attachment management
│   │   ├── Thumbnail.tsx       # Design image thumbnails
│   │   ├── ThreadColorEditor.tsx  # Needle color assignment editor
│   │   ├── StatusConfirm.tsx   # Status change confirmation popover
│   │   ├── StatusHistory.tsx   # Audit trail viewer
│   │   ├── RoleGate.tsx       # Role-based conditional rendering
│   │   ├── PortalSettings.tsx # Local customer-portal settings
│   │   ├── OnboardingWizard.tsx  # First-run setup wizard
│   │   ├── Toast.tsx          # Global toast notification system
│   │   ├── ErrorBoundary.tsx  # App-wide error recovery
│   │   ├── AIChat.tsx         # Reusable AI chat panel
│   │   ├── AIChatDrawer.tsx   # Persistent AI chat drawer (survives navigation)
│   │   ├── DebugConsole.tsx   # Real-time debug console (Ctrl+D)
│   │   ├── ComposeEmail.tsx   # Email compose/reply modal with attachments
│   │   ├── ImapSettings.tsx   # IMAP config with provider presets
│   │   ├── SmtpSettings.tsx   # SMTP config with TLS/STARTTLS
│   │   ├── AIProviderSettings.tsx # AI provider picker (Ollama + API-key providers)
│   │   ├── OllamaSettings.tsx # Ollama server status, model download/selection
│   │   ├── CloudBackupSettings.tsx # Cloud backup S3 config & management
│   │   ├── LoadingSpinner.tsx # Centered loading spinner with message
│   │   ├── EmptyState.tsx     # Reusable empty state (icon, title, action)
│   │   └── ProductLogo.tsx     # App logo component (SVG)
│   ├── lib/                # Business logic and utilities
│   │   ├── database.ts         # SQLite connection, schema, and migrations
│   │   ├── databaseAdapter.ts  # DatabaseAdapter abstraction (SQLite/PostgreSQL)
│   │   ├── dataMigration.ts    # SQLite → PostgreSQL data migration
│   │   ├── workstationSession.ts # Multi-workstation session management
│   │   ├── backup.ts           # Auto-backup system
│   │   ├── pricing.ts          # Pricing template calculator
│   │   ├── email.ts            # Email composition (mailto:)
│   │   ├── emailTemplates.ts   # Default email template content
│   │   ├── keyboard.tsx        # Keyboard shortcut system
│   │   ├── stitchPreview.ts    # Stitch file SVG renderer
│   │   ├── stitchFiles/        # Embroidery file parsers (DST/PES/JEF/EXP)
│   │   │   ├── parseDST.ts / parsePES.ts / parseJEF.ts / parseEXP.ts
│   │   │   └── types.ts        # Unified StitchFile interface
│   │   ├── debugLogger.ts      # Centralized debug logging infrastructure
│   │   ├── prospectEngine.ts   # B2B lead scoring for Customer Finder
│   │   ├── webSearch.ts        # Web search integration (Serper.dev, SerpAPI, Google CSE) + Crawl4AI
│   │   ├── inventoryDeduction.ts # Thread usage tracking
│   │   ├── threadColors.ts     # Isacord/Madeira color databases
│   │   ├── pantoneColors.ts    # Pantone TCX-to-hex lookup database
│   │   ├── csvParser.ts        # CSV import parser
│   │   ├── csvExport.ts        # CSV export utilities
│   │   ├── images.ts           # Image storage utilities
│   │   ├── theme.ts            # Theme management
│   │   ├── statusColors.ts     # Themed status badge colors
│   │   ├── statusLog.ts        # Status change audit logging
│   │   ├── mailbox.ts            # IMAP/SMTP orchestration layer
│   │   ├── cloudBackup.ts        # Cloud backup logic (S3 + encryption)
│   │   ├── trash.ts              # Soft delete and auto-purge
│   │   ├── featureFlags.ts     # HOSTED_SERVICES_ENABLED build-time switch
│   │   ├── serviceAvailability.ts # Hosted-service availability (hosted companion, hidden by default)
│   │   ├── cloudAuthClient.ts  # Hosted account activation and cloud JWTs (hosted companion, hidden by default)
│   │   ├── store.ts            # Zustand global state (user, connectivity, UI)
│   │   ├── auth.ts             # Password hashing (bcryptjs)
│   │   ├── permissions.ts      # Role-based access control (18 actions, 3 roles)
│   │   └── ai/                 # pi-agent-core integration and session storage
│   │       ├── agentFactory.ts # Model resolution and agent construction
│   │       ├── skillRouter.ts  # Per-message tool selection
│   │       ├── sessionBridge.ts # JSONL sessions, branching, and export
│   │       ├── index.ts        # Public AI exports
│   │       └── skills/         # 30 AI skill modules
│   │           ├── registry.ts     # Skill registration and execution
│   │           ├── lookupCustomer.ts / lookupOrder.ts / lookupDesign.ts
│   │           ├── checkInventory.ts / checkInvoices.ts
│   │           ├── draftEmail.ts / calculatePricing.ts
│   │           ├── createOrder.ts / createQuote.ts / createInvoice.ts  # Write skills
│   │           ├── updateOrderStatus.ts / adjustInventory.ts           # Write skills
│   │           ├── searchProspects.ts / lookupProspect.ts              # Prospect skills
│   │           ├── findProspectContact.ts / draftOutreach.ts           # Prospect skills
│   │           └── index.ts    # Registers all skills
│   └── pages/              # Route page components
│       ├── Dashboard.tsx       # Overview with stats and recent orders
│       ├── Orders.tsx          # Order list
│       ├── OrderDetail.tsx     # Order detail with job sheet, notifications
│       ├── OrderForm.tsx       # Order create/edit with pricing calculator
│       ├── Customers.tsx       # Customer list
│       ├── CustomerDetail.tsx  # Customer detail with order/design history
│       ├── CustomerForm.tsx    # Customer create/edit
│       ├── Designs.tsx         # Design library
│       ├── DesignDetail.tsx    # Design versions, files, previews, approvals
│       ├── DesignForm.tsx      # Design create/edit
│       ├── Invoices.tsx        # Invoice list with date filters
│       ├── InvoiceDetail.tsx   # Invoice detail with print layout
│       ├── InvoiceForm.tsx     # Invoice create/edit
│       ├── ProductionQueue.tsx # Kanban production board
│       ├── ThreadInventory.tsx # Thread spool management
│       ├── Reports.tsx         # Revenue and order reports
│       ├── Settings.tsx        # App configuration
│       ├── PricingTemplates.tsx # Pricing template editor
│       ├── EmailTemplates.tsx  # Email template configuration
│       ├── DataImport.tsx      # CSV import wizard
│       ├── DataExport.tsx      # CSV export wizard
│       ├── UserGuide.tsx       # In-app searchable help
│       ├── ProductionAnalytics.tsx # Production metrics dashboard
│       ├── AutomationRules.tsx    # Automation rule builder
│       ├── PurchaseOrders.tsx     # Purchase order management
│       ├── InventoryLog.tsx       # Inventory transaction log
│       ├── Trash.tsx              # Soft delete recovery
│       ├── Mailbox.tsx            # Email mailbox (IMAP client)
│       ├── Calendar.tsx           # Production calendar (month/week/day)
│       ├── CustomerFinder.tsx     # AI-powered prospect discovery
│       ├── TaskPlanner.tsx        # Daily/weekly task planning and AI assignment
│       ├── QuickBooksSettings.tsx # QuickBooks Online sync (hosted companion, hidden by default)
│       ├── AIUsageHistory.tsx     # AI usage and cost history
│       ├── Login.tsx              # Authentication login screen
│       └── AIChat.tsx             # AI Assistant standalone chat page
├── src-tauri/              # Tauri/Rust backend
│   ├── src/
│   │   ├── lib.rs             # Tauri command registration
│   │   ├── smtp.rs            # SMTP email sending + attachments (lettre)
│   │   ├── imap.rs            # IMAP mailbox client (async-imap + tokio-rustls)
│   │   ├── cloud_backup.rs    # S3 upload/download with AES-256 encryption
│   │   ├── web_search.rs      # Web search (Serper.dev/SerpAPI/Google Custom Search) + Crawl4AI scraping
│   │   └── portal.rs          # Embedded customer portal HTTP server
│   └── capabilities/       # Tauri permission config
├── shared/types/          # Shared TypeScript API contracts
├── tools/                 # Standalone utility scripts
│   └── folders-to-csv.py     # Convert folder names → customer import CSV
├── docs/                  # Documentation
│   ├── HOSTED-BOUNDARY.md           # What the optional hosted companion is (not in this repo)
│   └── LAN-SETUP-GUIDE.md           # Multi-workstation PostgreSQL setup
├── CLAUDE.md               # AI agent context (canonical; AGENTS.md points here)
├── CONTRIBUTING.md         # Contribution guidelines & documentation governance
├── PLANNING.md             # Project plan, data model, and roadmap (single source of truth)
├── CHANGELOG.md            # Feature changelog
├── DEV-GUIDE.md            # Developer setup and troubleshooting
└── package.json
```

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+K` | Open search |
| `Ctrl+J` | Toggle AI Assistant |
| `Ctrl+D` | Toggle Debug Console |
| `?` | Toggle shortcuts help |
| `g` then `d` | Go to Dashboard |
| `g` then `o` | Go to Orders |
| `g` then `p` | Go to Production |
| `g` then `c` | Go to Customers |
| `g` then `e` | Go to Designs |
| `g` then `t` | Go to Thread Stock |
| `g` then `i` | Go to Invoices |
| `g` then `r` | Go to Reports |
| `g` then `s` | Go to Settings |
| `g` then `h` | Go to User Guide |
| `n` then `o` | New Order |
| `n` then `c` | New Customer |
| `n` then `e` | New Design |
| `n` then `i` | New Invoice |

Shortcuts are disabled when typing in input fields.

## Community and Hosted Offerings

The Apache-2.0 community application includes all local and self-managed functionality. It has no local invoice cap, seat limit, workstation limit, feature tier, upgrade prompt, or offline license key.

Huginn Industries may charge for hosted services, official support and distribution, and managed deployments. Availability of those services is based on explicit configuration and authentication, not on local feature entitlements.

---

## Data Safety

- **Offline-first** — Local and self-managed workflows do not require a Huginn-hosted service; explicitly networked integrations require their configured provider
- **Auto-backup** — Configurable daily/weekly backups to AppData, keeps latest 10
- **Hash-based dedup** — SHA-256 prevents duplicate file storage
- **Soft delete** — Removing files marks them inactive; nothing is permanently deleted
- **Portable** — Use Settings → Full Backup to move everything to a new machine (on Linux the database and the rest of the app data live in different folders; see DEV-GUIDE.md)

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) for
code patterns, the repository-pattern rules, and the feature checklist. By
participating, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

- **Found a bug or have an idea?** Open an issue using the templates.
- **Security issue?** Please report it privately — see [SECURITY.md](SECURITY.md).

## License

Licensed under the **Apache License, Version 2.0**. See [LICENSE](LICENSE) and
[NOTICE](NOTICE) for details.

"Aimbroidery" and "Huginn Industries" are trademarks of Huginn Industries.
The Apache-2.0 license does not grant permission to use these names, logos,
or branding except as needed to describe the origin of the software (see
section 6 of the license). If you distribute a modified version, please use
your own product name and branding.
