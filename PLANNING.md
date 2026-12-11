# shop-tools — Project Plan

## Overview

**shop-tools** (product name **Aimbroidery**) is an Apache-2.0, cross-platform, offline-first desktop application for managing embroidery businesses of any size, from solo operators to multi-site production shops. It replaces spreadsheets, notes, and generic software with a purpose-built tool that tracks orders, customers, designs, embroidery files, thread details, inventory, invoicing, and production.

Shops trust it with business-critical data, so engineering decisions (architecture, security, error handling, data integrity) are held to a production standard.

**Users:** Solo operators through enterprise teams. Local SQLite and self-managed PostgreSQL deployments have no seat or workstation limit.
**Scale:** Handles single-user SQLite through multi-workstation PostgreSQL with role-based access control. AI-powered prospecting, agentic order management, and production analytics grow with the business.
**Platform:** Windows desktop (primary), with cross-platform support via Tauri v2.
**Hosted companion:** An optional Huginn-operated service is designed but not operated for the community release and is not part of this repository. See `docs/HOSTED-BOUNDARY.md`.

## Current Product Boundary

- The Apache-2.0 community application includes all local and self-managed functionality.
- There are no local invoice, seat, workstation, or feature-tier limits, no local upgrade prompts, and no offline license keys.
- Local authentication and RBAC remain security controls and are available in every installation.
- Optional Huginn-operated hosted services, official support/distribution, and managed deployments may be paid.
- Hosted-service availability depends on explicit configuration and cloud authentication, never on local feature tiers.
- **No hosted backend is operated for the 1.1.0 community release.** The hosted-service client code stays behind `HOSTED_SERVICES_ENABLED` (`src/lib/featureFlags.ts`); managed AI without your own key, the internet-facing customer portal, and live QuickBooks Online sync are roadmap items. AI works with the shop's own Ollama server or API key (Anthropic, OpenAI, Google, OpenRouter, Groq, xAI, Mistral, or any OpenAI-compatible endpoint).

Historical phase records below describe behavior at the time it was implemented. Where those records mention client-side licensing, feature gates, invoice caps, or workstation limits, this Current Product Boundary supersedes them; the historical text is retained to preserve implementation history.

---

## Core Problems to Solve

1. **Design chaos** — Designs live in a "dump" folder with no organization. Hard to find the right version of a finalized design, especially for repeat orders.
2. **No version tracking** — Multiple revisions of a design exist with no clear record of which is production-ready, or why variants exist (garment size, color, customer revision).
3. **Stitch detail loss** — Thread color assignments, stitch counts, and machine settings aren't recorded alongside design files, so repeat orders require re-figuring details.
4. **Order history gaps** — No reliable way to look up what was done for a past customer, what was charged, or what files were used.
5. **Invoicing scattered** — Financial tracking is separate from order tracking, leading to duplicated effort and lost details.

---

## Tech Stack

| Layer | Choice | Rationale |
|-------|--------|-----------|
| **Desktop shell** | **Tauri v2** | Lightweight (~5–10 MB vs Electron's ~150 MB), cross-platform (Windows/Mac/Linux), modern, active ecosystem. Rust backend is minimal — most logic lives in the frontend. |
| **Frontend** | **React 19 + TypeScript** | Large ecosystem, abundant learning resources, strong typing for maintainability. |
| **Styling** | **Tailwind CSS v4** | Utility-first CSS with custom CSS properties for theming (light/dark mode). All components built in-house — no external component library. |
| **Database** | **SQLite** (via `tauri-plugin-sql`) | Perfect for offline single-user. Portable (single file), fast, zero-config. Easy to back up (copy one file). Raw SQL queries for full control. |
| **File storage** | **Managed local directory** | Embroidery files (DST, ISI) and images copied into AppData with database references. SHA-256 dedup. Original files preserved. |
| **Icons** | **Lucide React** | Clean, consistent icon set with tree-shaking. |
| **Build tooling** | **Vite** | Fast dev server, works great with Tauri and React. |
| **QR codes** | **qrcode** (npm) | Client-side QR code generation for job sheet printing. |

### Why Tauri over Electron?

- **Much smaller** install size (critical for a simple business tool)
- **Lower memory usage** (matters when embroidery software is also running)
- **Native feel** on Windows
- **Security** — Rust backend, no Node.js runtime exposed
- The Rust side stays thin — it handles file I/O and database access; all UI logic is standard web tech you already know

### Alternative: Electron

If Tauri's Rust layer proves frustrating, Electron is a solid fallback. The frontend code (React/TypeScript) transfers directly — only the backend integration layer changes. This plan is designed so the switch is low-cost.

---

## Data Model (Core Entities)

### Customers
```
Customer
├── id (auto)
├── name
├── company (optional)
├── email
├── phone
├── address
├── notes
├── created_at
└── updated_at
```

### Orders
```
Order
├── id (auto)
├── order_number (human-readable, e.g., "2026-0342")
├── customer_id → Customer
├── status (quote / approved / in_production / completed / delivered / cancelled)
├── order_date
├── due_date
├── garment_type (e.g., "polo", "cap", "jacket")
├── garment_color
├── garment_brand_style (e.g., "Gildan 18500")
├── garment_source (customer_supplied / ordered)
├── garment_supplier (optional — where blanks were ordered from)
├── garment_cost (optional — cost of blanks for margin tracking)
├── quantity
├── price_per_unit
├── total_price
├── rush (boolean)
├── notes (rich text / markdown)
├── created_at
└── updated_at
```

### Designs
```
Design
├── id (auto)
├── name (e.g., "Acme Corp Logo - Left Chest")
├── customer_id → Customer (optional, null = stock/shared design)
├── description
├── placement (e.g., "left chest", "back", "cap front")
├── width_inches
├── height_inches
├── stitch_count
├── decoration_type (embroidery / applique / both)
├── status (draft / in_revision / approved / production_ready)
├── notes
├── created_at
└── updated_at
```

### Design Versions
```
DesignVersion
├── id (auto)
├── design_id → Design
├── version_number (1, 2, 3...)
├── label (e.g., "v2 — adjusted density for caps", "final — customer approved 3/15")
├── is_production_ready (boolean)
├── change_notes (what changed from prior version)
├── created_at
```

### Design Files (embroidery stitch files)
```
DesignFile
├── id (auto)
├── design_version_id → DesignVersion
├── file_name (original name)
├── file_path (managed storage path)
├── file_format (DST, ISI, etc.)
├── file_hash (SHA-256, for dedup/integrity)
├── variant_label (e.g., "S-M sizing", "XL-2XL sizing", "dark garments", "light garments")
├── notes
├── created_at
```

### Thread Profiles (color recipes per design version)
```
ThreadProfile
├── id (auto)
├── design_version_id → DesignVersion
├── variant_label (ties to DesignFile variant if applicable)
├── name (e.g., "Standard colors" or "Dark garment colors")
```

### Thread Colors (individual needle assignments)
```
ThreadColor
├── id (auto)
├── thread_profile_id → ThreadProfile
├── needle_position (1, 2, 3... — order on the machine)
├── color_name (e.g., "Royal Blue")
├── color_code (manufacturer code, e.g., "Madeira 1177")
├── thread_brand (e.g., "Madeira", "Isacord")
├── hex_color (auto-populated from brand databases or Pantone lookup)
├── pantone_code (optional — Pantone TCX code, e.g., "19-4052")
├── notes (e.g., "substitute OK: Isacord 3622")
```

### Design Approvals (revision tracking with customer)
```
DesignApproval
├── id (auto)
├── design_version_id → DesignVersion
├── customer_id → Customer
├── status (pending_review / revision_requested / approved / rejected)
├── sent_date (when proof was sent to customer)
├── response_date (when customer responded)
├── customer_feedback (what they said — text)
├── proof_file_path (optional — image/PDF of what was sent to customer)
├── created_at
```

### Sew-Outs (test samples before production)
```
SewOut
├── id (auto)
├── design_version_id → DesignVersion
├── order_id → Order (optional — may be pre-order)
├── thread_profile_id → ThreadProfile (which color recipe was tested)
├── design_file_id → DesignFile (which stitch file was used)
├── garment_description (e.g., "black Gildan 18500, size L")
├── result (pass / fail / needs_adjustment)
├── notes (what was observed — registration off, density too high, etc.)
├── photo_path (optional — photo of the sew-out result)
├── created_at
```

### Images (polymorphic attachments)
```
Image
├── id (auto)
├── entity_type ('design' | 'sew_out')
├── entity_id (FK to the entity)
├── file_name (original filename)
├── file_path (managed storage path under AppData/images/)
├── file_hash (SHA-256 for dedup)
├── is_primary (boolean — the thumbnail image for line items)
├── sort_order
├── created_at
```

### Pricing Templates
```
PricingTemplate
├── id (auto)
├── name
├── is_default (boolean)
├── base_price
├── price_per_1k_stitches
├── color_change_fee
├── min_price
├── quantity_breaks (JSON array of {min_qty, discount_percent})
├── placement_fees (JSON object of placement → fee)
├── notes
├── created_at
├── updated_at
```

### Users (auth & multi-user)
```
User
├── id (auto)
├── username (unique)
├── display_name
├── password_hash (bcrypt)
├── role ('owner' | 'manager' | 'operator')
├── is_active (boolean, soft deactivation)
├── last_login
├── created_at
└── updated_at
```

### Status Changes (audit log)
```
StatusChange
├── id (auto)
├── entity_type ('order' | 'invoice' | 'design' | 'design_approval')
├── entity_id (FK to the entity)
├── old_status
├── new_status
├── user_id → User (optional — who made the change)
├── changed_at
```

### Thread Inventory (spool stock tracking)
```
ThreadSpool
├── id (auto)
├── thread_brand (e.g., "Madeira", "Isacord")
├── color_code (manufacturer code, e.g., "Madeira 1177")
├── color_name (e.g., "Royal Blue")
├── hex_color (optional — for UI color swatch display)
├── pantone_code (optional — Pantone TCX code)
├── quantity_on_hand (number of spools)
├── minimum_stock (reorder alert threshold)
├── spool_size (e.g., "5000m", "1000m")
├── cost_per_spool
├── supplier
├── notes
├── created_at
└── updated_at
```

### Order Line Items (links orders to specific designs)
```
OrderLineItem
├── id (auto)
├── order_id → Order
├── design_id → Design
├── design_version_id → DesignVersion
├── design_file_id → DesignFile (specific variant used)
├── thread_profile_id → ThreadProfile
├── placement
├── quantity
├── unit_price
├── notes
```

### Invoices
```
Invoice
├── id (auto)
├── invoice_number (human-readable)
├── order_id → Order
├── customer_id → Customer
├── status (draft / sent / paid / overdue / cancelled)
├── subtotal
├── tax_rate (default from Settings, overridable per invoice)
├── tax_amount
├── discount
├── total
├── issue_date
├── due_date
├── paid_date
├── payment_method
├── notes
├── created_at
└── updated_at
```

### Email Templates
```
EmailTemplate
├── id (auto)
├── template_key (unique — e.g., "proof_request", "order_approved")
├── subject
├── body (supports placeholders: {{customer_name}}, {{design_name}}, {{version}}, {{business_signature}})
├── created_at
├── updated_at
```

### App Settings
```
Settings (key-value store)
├── business_name
├── business_address
├── business_phone
├── business_email
├── business_logo_path
├── default_tax_rate (default: 0.06 for Michigan 6%)
├── invoice_number_prefix (e.g., "INV-")
├── order_number_prefix (e.g., "2026-")
├── theme ('light' | 'dark' | 'system')
├── needles_per_head (default: 15)
├── card_processing_fee_percent (percentage-based fee for card payments)
├── payment_terms_days (default: 15)
├── late_fee_amount (monthly late fee, e.g., $15)
├── data_directory (path to EmbroideryShopData/)
├── backup_directory
├── ai_provider (ollama / anthropic / openai)
├── ai_ollama_endpoint
├── ai_ollama_model
├── ai_anthropic_key (encrypted)
├── ai_anthropic_model
├── ai_openai_key (encrypted)
├── ai_openai_model
```

### Relationships Summary
```
Customer ──< Order ──< OrderLineItem >── Design ──< Image (entity_type='design')
   │            │                          │
   │            │                    DesignVersion ──< DesignFile
   │            │                          │    │
   │            │                          │   DesignApproval
   │            │                          │
   │            ├──< SewOut ──< Image  ThreadProfile ──< ThreadColor
   │            │   (entity_type='sew_out')                │
   │            ▼                                   ThreadSpool
   │         Invoice                              (inventory stock)
   │
   └── DesignApproval (customer reviews proofs)
```

---

## File Management Strategy

### Managed Storage Structure
```
AppData/Roaming/com.shop-tools.app/
├── embroidery_shop.db                   ← SQLite database
├── embroidery_shop.db-shm              ← SQLite WAL files
├── embroidery_shop.db-wal
├── designs/
│   └── {hash_prefix}_{filename}         ← embroidery stitch files (DST, ISI, etc.)
├── images/
│   └── {hash_prefix}_{filename}         ← image attachments (PNG, JPG, WebP, etc.)
└── backups/
    └── embroidery_shop_2026-03-20.db    ← auto-backup snapshots
```

### Key Principles
- **Import, don't reference** — Files are copied into managed storage on import. Originals stay untouched.
- **Hash-based dedup** — SHA-256 hash prevents storing the same file twice.
- **Never delete** — "Removing" a file marks it inactive in the DB; the file stays on disk.
- **One-click export** — Any design file can be exported/copied back out for the machine.
- **Backup = copy folder** — The entire `EmbroideryShopData/` folder can be copied to a USB drive or cloud sync folder for backup.

---

## Feature Phases

### Phase 1 — Foundation (MVP)
> Goal: Replace the dump folder and spreadsheets with something better immediately.

- [x] Project scaffolding (Tauri + React + SQLite)
- [x] Database schema and migrations
- [x] **Customer management** — Add, edit, search, list customers
- [x] **Design library** — Add designs, upload DST/ISI files, version tracking, thread color profiles
- [x] **Design approvals** — Track proof send/response cycles per design version, record customer feedback and revision requests
- [x] **Sew-out tracking** — Log test sew-outs with results (pass/fail/adjust), link to specific file + thread profile used, attach photos
- [x] **Basic order tracking** — Create orders, link to designs, set status, add notes, track garment source (customer-supplied vs. ordered + supplier/cost)
- [x] **Search** — Full-text search across customers, designs, orders, and notes
- [x] **File import** — Drag-and-drop or browse to import embroidery files into managed storage with SHA-256 dedup
- [x] **Dashboard** — Overview of active orders, upcoming due dates, recent activity

### Phase 2 — Invoicing & Financial Tracking
> Goal: Consolidate financial tracking into the same tool.

- [x] **Invoice generation** — Create invoices from orders, auto-populate line items (order-level pricing + garment details + per-design line items)
- [x] **Invoice PDF export** — Print-friendly layout with browser "Save as PDF" support
- [x] **Payment tracking** — Mark invoices paid, track payment method
- [x] **Basic reporting** — Revenue by period, orders by customer, top designs
- [x] **Quote/estimate mode** — Create quotes that convert to orders when approved
- [x] **Invoice date filters** — Filter invoices by date range (30/60/90 days, 6/12 months)

### Phase 3 — Production Workflow & Inventory
> Goal: Streamline the day-to-day production process and track consumables.

- [x] **Production queue** — Kanban board with drag-and-drop status transitions (Approved → In Production → Completed → Delivered), rush/overdue indicators, machine filter
- [x] **Machine assignment** — Settings-driven machine names with dropdown in order form/detail, shown on kanban cards and job sheets
- [x] **Print job sheets** — One-page printable summary per order with garment details, thread color charts (needle position, color, code, brand, hex swatch), and notes
- [x] **Repeat order workflow** — "Reorder" button on completed/delivered orders pre-fills new order with all details and copies design line items
- [x] **Thread inventory** — Track spool stock levels (brand, color code, quantity on hand, spool size, cost)
- [x] **Low stock alerts** — Configurable minimum-stock thresholds per color; dashboard warnings when below threshold
- [x] **Thread usage linking** — Thread availability indicators (green/yellow/red) on order line items; "In Use" badges on inventory spools showing active order count

### Phase 4 — Polish & Quality of Life
> Goal: Make it delightful and efficient to use daily.

- [x] **Image attachments** — Attach images (PNG, JPG, WebP) to designs and sew-outs. Display thumbnails next to line items in orders and invoices. Polymorphic `images` table with SHA-256 dedup.
- [x] **Dark mode & theming** — Light/dark/system theme modes with CSS custom property overrides. Theme toggle in sidebar and Settings. All status badges and contextual backgrounds use themed variables. Print always forces light mode.
- [x] **Improved UI contrast** — Better visual separation between forms/cards and page background. Shadow tokens for elevation cues. Auto-applied card shadows via CSS compound selector.
- [x] **Pricing matrix** — Configurable pricing templates with base price, per-1K-stitch rate, color change fees, quantity breaks, and placement surcharges. Live price preview calculator. Integrated into order form with "Calculate Price" button. Managed via Settings > Pricing Templates.
- [x] **QR codes on job sheets** — QR code encoding the order number printed on each job sheet header. Uses `qrcode` library for client-side generation. Designed for USB barcode/QR scanners that act as keyboard input.
- [x] **Email proof/mockup delivery** — "Email Proof" button in design approval form opens the user's email client (via `mailto:`) pre-populated with customer email, design name, version, and a professional proof request body.
- [x] **Order status notifications** — "Notify Customer" button on order detail pages opens the user's email client with a status-appropriate message (quote ready, approved, in production, complete, delivered).
- [x] **Design file preview** — DST stitch files render as SVG thumbnails showing stitch paths with color changes. Preview button on design file listings in DesignDetail.
- [x] **Thread color visualization** — Built-in color database for Isacord and Madeira thread brands. Auto-lookup of hex colors when entering brand + color code in ThreadColorEditor and ThreadInventory. Brand name suggestions via datalist.
- [x] **Keyboard shortcuts** — Two-key chord system: `g+o` to navigate (Dashboard, Orders, Production, etc.), `n+o` to create new items. `?` shows help panel. `Ctrl+K` for search.
- [x] **Auto-backup** — Configurable interval (manual/daily/weekly) in Settings. Copies SQLite database to AppData/backups/ with timestamps. Auto-prunes to keep latest 10 backups. Checks on app startup.
- [x] **Data import wizard** — CSV import for customers and orders via Settings > Import Data. Column mapping UI with auto-detection, preview, and error reporting. Orders auto-create customers when needed.
- [x] **Data export** — CSV export wizard for customers and orders via Settings > Export Data.
- [x] **Email templates** — Configurable email templates in Settings for proof requests, approvals, revisions, and order status notifications. Placeholder variables with live preview. Default templates seeded on first run.
- [x] **Pantone color support** — `pantone_code` field on thread colors and spools. Built-in Pantone TCX-to-hex lookup database (~200+ colors). Auto-fill in ThreadColorEditor and ThreadInventory.
- [x] **Thread profiles from inventory** — "Pick from Inventory" dropdown in ThreadColorEditor with search, color swatches, and stock status indicators.
- [x] **Enhanced job sheets** — Design thumbnails, color swatches in thread charts, customer contact info, garment details, rush indicator, and improved layout.
- [x] **Card processing fee** — Configurable processing fee percentage in Settings, shown as invoice line item.
- [x] **Updated pricing model** — Stitch threshold and overage rate fields. Separate hat vs. regular base prices. Add-on surcharges for puff/3D, specialty garments, tag lines, individual names, re-bagging, and special thread.
- [x] **Applique support** — `decoration_type` field on designs and line items (embroidery/applique/both). Applique-specific pricing with letter/number/nameplate rates, per-color pricing, and digitizing surcharge. Visual badges on orders and job sheets.
- [x] **Late payment fees** — Configurable payment terms (15-day default) and monthly late fee in Settings. Overdue tracking and fee calculation on invoices.
- [x] **15-needle machine config** — Configurable needles-per-head in Settings (default: 15). ThreadColorEditor adapts to configured needle count.
- [x] **User guide** — In-app searchable help page covering workflows, features, tips, and keyboard shortcuts.
- [x] **Business logo** — Upload logo in Settings for invoices and quotes.
- [x] **App version display** — Version shown in sidebar header.
- [x] **shop-tools rebrand** — Application renamed with updated branding throughout.

### Phase 0 — Foundation (Architecture Refactoring)
> Goal: Build the foundation needed for multi-user support and multiple database backends.

- [x] **Data access layer (repository pattern)** — Extracted 150+ direct SQL queries from page components into repository modules (`src/lib/repositories/`). Now 18 repositories: customer, order, design, invoice, threadSpool, settings, dashboard, report, user, ai, mailbox, prospect, calendar, jobExpense, inventoryTransaction, trash, supply, purchaseOrder. Components call repository methods instead of raw `query()`/`execute()`.
- [x] **Test suite** — Vitest configured for colocated `*.test.ts` files.
- [x] **Feature flags** — An early local licensing and feature-flag layer; since removed, so every local feature is unrestricted.
- [x] **Global state management** — Zustand store (`src/lib/store.ts`) for the current user and online/offline connectivity status.

### Phase 5 — Auth & Multi-User
> Goal: Support multiple user accounts with role-based access control.

- [x] **Users table** — `users` table with bcrypt password hashing, soft deactivation, last login tracking
- [x] **Login screen** — Local accounts with bcrypt-hashed passwords; the first run creates the owner account.
- [x] **Role-based access control** — Three cascading roles (owner > manager > operator) with 18 granular actions. `canAccess()` API and `RoleGate` component.
- [x] **User management** — Settings section (owner only) for adding, editing, and deactivating users
- [x] **Audit trail** — `created_by` columns on orders, invoices, designs. `user_id` on status_changes.
- [x] **Owner setup** — The first run asks for the owner's username and a password of at least 12 characters.

### Phase 6 — AI Design Assistant
> Goal: Bring AI assistance directly into the embroidery workflow.

- [x] **AI provider settings** — Settings section for configuring Ollama (local), Anthropic Claude, or OpenAI. Endpoint/API key/model inputs with "Test Connection" button and status indicator.
- [x] **Chat panel** — Reusable `AIChat` component with message bubbles, conversation history, suggested prompts, loading states. Shown as collapsible panel on DesignDetail and OrderDetail pages.
- [x] **Design brainstorming** — AI button on DesignDetail page opens context-aware chat pre-loaded with design data (name, stitch count, placement, colors, customer).
- [x] **Customer communication drafts** — AI on OrderDetail page can draft status updates, suggest pricing, advise on garment approaches.
- [x] **Thread color recommendations** — General and design-context AI chat can suggest thread brand/color codes.
- [x] **Stitch optimization advice** — AI chat supports embroidery-specific questions about density, underlay, and pull compensation.
- [x] **Conversation history** — `ai_conversations` + `ai_messages` tables. Conversations linked to designs/orders with full CRUD. History browser in chat panel.

#### AI Provider Architecture
```
Settings → AI Providers
├── Ollama (local, free, offline — aligns with offline-first principle)
│   ├── endpoint: http://localhost:11434
│   └── model: user-selected from available models
├── Anthropic Claude (cloud, API key required)
│   ├── api_key: (encrypted in settings)
│   └── model: claude-sonnet-4-6 (default)
└── OpenAI (cloud, API key required)
    ├── api_key: (encrypted in settings)
    └── model: gpt-4o (default)
```

- Ollama support means AI features work fully offline when a local model is running
- Provider is user-selectable; the app abstracts over the different APIs
- API keys stored encrypted in the local database, never transmitted except to the configured provider

### Phase 7 — Licensing (superseded)

An early local licensing layer (feature gates, an invoice cap, upgrade prompts) was built here and later removed. The community application has no local tiers or limits.

### Phase 8 — Multi-Workstation LAN (DONE)
> Goal: Multiple workstations in one shop sharing the same data over the local network. Target: up to 20 concurrent users.

This is the largest remaining infrastructure change. The repository pattern (Phase 0) was designed specifically to enable this.

- [x] **DatabaseAdapter abstraction** — Created `databaseAdapter.ts` with `DatabaseAdapter` interface, `SqliteAdapter`, and `PostgresAdapter` classes. Repositories call `query()`/`execute()` unchanged — the adapter handles SQL dialect translation (`datetime('now')` → `CURRENT_TIMESTAMP`, `INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`, `AUTOINCREMENT` → `SERIAL`, etc.).
- [x] **PostgreSQL schema migrations** — Full PostgreSQL DDL in `runPostgresMigrations()` with proper types (SERIAL, TIMESTAMP, GIN full-text search index instead of FTS5).
- [x] **Tauri SQL plugin** — Enabled `postgres` feature in Cargo.toml alongside `sqlite`.
- [x] **Connection configuration UI** — Settings page section with Local/Network toggle, PostgreSQL host/port/db/user/password fields, Test Connection, and Connect & Switch buttons.
- [x] **Data migration tool** — `dataMigration.ts` with `migrateToPostgres()` function that reads all tables from SQLite, inserts into PostgreSQL (with serial sequence reset), and provides progress callbacks. UI in Settings shows per-table progress log.
- [x] **Session management** — `workstationSession.ts` with `registerSession()`, `endSession()`, heartbeat every 30s, stale detection (2 min). Sessions tracked in `workstation_sessions` table.
- [x] **Tests** — 9 new tests for SQL translation, URL building, and config defaults. 96 total tests passing.
- [x] **LAN server setup guide** — Step-by-step guide covering PostgreSQL installation, database creation, network configuration, firewall setup, shop-tools connection, data migration, and troubleshooting. Located at `docs/LAN-SETUP-GUIDE.md`.

### Phase 9 — Production Hardening (DONE)
> Goal: Polish for public release. Stable, tested, documented.

- [x] **Onboarding flow** — First-run wizard (OnboardingWizard component) with 4 steps: Business Info, Machines, Invoicing, Done. Detects first run via absence of `onboarding_completed` setting.
- [x] **Global toast system** — ToastProvider/useToast context with 4 types (success, error, warning, info). Auto-dismiss after 4s. Available app-wide.
- [x] **Error boundary** — ErrorBoundary component wraps entire app. Catches unhandled React rendering errors with user-friendly recovery screen.
- [x] **Error handling audit** — Identified 25+ uncaught promise chains across 13 page files. Global ErrorBoundary catches worst cases. Inline improvements deferred to incremental PRs.
- [x] **End-to-end workflow tests** — 26 new tests covering 5 workflows: order pricing, auth/RBAC, DB SQL translation, and the workflows that existed at the time. 122 total tests.
- [ ] **Installer polish** — Windows .msi with icon, signing, auto-update. (Ops task, deferred.)
- [ ] **Performance testing** — 10K+ orders, 1K+ customers stress test. (Manual task, deferred.)
- [x] **User guide updates** — In-app UserGuide updated with new sections: AI Design Assistant (setup, workflow integration, conversation history), Multi-User & Roles (roles, user management, audit trail), and Multi-Workstation LAN (overview, setup steps). Settings section also updated with new settings areas.

### Phases 10–13 — Roadmap
> Detailed implementation notes for Phases 10–13 follow in this document.

### Phase 10 — Bug Fixes & Polish
> Goal: Fix broken/poor UX before adding new features.

- [x] **Batch inventory stock addition** — Added quantity input field to the supply adjustment modal so users can add/remove N items at once instead of confirming each +1/-1 individually. (`src/pages/ThreadInventory.tsx`)
- [x] **Status history — capture user** — Added `user_id` to SQLite base schema, updated `StatusChange` interface with `user_display_name`, updated all 9 `logStatusChange()` call sites to pass `currentUser?.id`, and display user name in `StatusHistory.tsx`. (`src/lib/database.ts`, `src/lib/statusLog.ts`, `src/components/StatusHistory.tsx`, detail pages)
- [x] **Delete popup text fix** — Updated delete confirmations from "cannot be undone" to "will be moved to Trash and can be recovered later" for soft-delete entities. (`src/pages/OrderDetail.tsx`, `InvoiceDetail.tsx`, `CustomerForm.tsx`, `DesignDetail.tsx`)
- [x] **CSV export path fix** — Replaced string concatenation `${base}${tempName}` with `join()` from `@tauri-apps/api/path` for cross-platform correctness. Also fixed same pattern in `backup.ts`. (`src/pages/DataExport.tsx`, `src/lib/backup.ts`)

### Phase 11 — AI Enhancement
> Goal: Upgrade the AI assistant from simple chat to an agentic, context-rich system.

- [x] **AI web search** — SerpAPI/Serper/Google Custom Search integration in `web_search.rs` + Crawl4AI webpage fetching. Results fed as context to AI conversations.
- [x] **Agentic AI with skills** — 22 skills in `src/lib/ai/skills/` with tool-calling via `toolLoop.ts` (up to 5 rounds). Read + write + analysis skills with confirmation flow and RBAC gating.
- [x] **Real-time database read access for AI** — `ai_db_access` toggle in Settings. 22 skills with `requiresDbAccess: true` query live data.
- [x] **AI limitations blurb** — Collapsible info panel toggled by ⓘ icon next to "AI Assistant" header. Covers local LLM hardware requirements, cloud provider API key costs, accuracy caveats, and write-action confirmation. (`src/components/AIChat.tsx`)
- [x] **pi-ai agent migration** — Replaced hand-rolled AI providers (anthropic.ts, openai.ts, ollama.ts, shop-tools.ts, toolLoop.ts) with `@mariozechner/pi-ai` + `@mariozechner/pi-agent-core` framework. Unified provider abstraction via `agentFactory.ts` (`resolveModel`, `createAgent`), streaming via pi-ai `streamSimple`/`completeSimple`, tool-calling via Agent class. Deleted 6 old provider files. (`src/lib/ai/agentFactory.ts`, `src/lib/ai/connectionTest.ts`, `src/lib/ai/index.ts`, `src/lib/prospectEngine.ts`)
- [x] **AI assistant UI redesign** — Replaced side-panel drawer with floating draggable/resizable overlay (`AIFloatingPanel.tsx`). FAB button (bottom-right), nav bar button, and Ctrl+J keyboard shortcut all open the panel. Features: markdown rendering with code blocks, copy buttons per message, tool-step accordion, auto-resizing textarea, context indicator badge, retry on last message, suggested prompts empty state. Geometry persisted to settings DB. (`src/components/AIFloatingPanel.tsx`, `src/components/AIChat.tsx`, `src/App.css`)

### Phase 12 — Communication & Reporting
> Goal: Upgrade reporting with export capabilities and add real email integration with AI context.

- [x] **Reports export (Excel/CSV/PDF)** — Export dropdown on Reports page (CSV, Excel .xlsx, PDF) with date range filtering, summary cards, and auto-sized columns. Also added to ProductionAnalytics page (6 tabs exportable). Libraries: `xlsx`, `jspdf`, `jspdf-autotable`. (`src/pages/Reports.tsx`, `src/pages/ProductionAnalytics.tsx`, `src/lib/reportExport.ts`)
- [x] **Built-in email client with AI integration** — Full IMAP mailbox (Phase 18) with folder navigation, compose/reply, and SMTP sending (Phase 15). AI uses email context via skills.

### Phase 13 — Setup & Documentation
> Goal: Improve onboarding and PostgreSQL setup experience.

- [x] **PostgreSQL setup guidance** — `docs/LAN-SETUP-GUIDE.md` with comprehensive multi-workstation instructions. Settings has full PostgreSQL config UI with test + migration.

### Future Ideas (Backlog)
> Ideas to revisit after launch. Not committed to any timeline.
> The committed Phase 10–13 work is recorded in the phase sections above.

#### AI-Powered Features (Selling Points)

- [x] **AI Lead Generation & Outreach** — Customer Finder page with prospect discovery via web search, lead scoring, contact lookup, and outreach drafting (4 AI skills: searchProspects, lookupProspect, findProspectContact, draftOutreach).
- [x] **AI Quote Builder** — `createQuote` AI skill generates structured quotes from natural language with confirmation workflow.
- [ ] **AI Design Advisor** — Analyze stitch files and flag potential production issues before they hit the machine: too-dense fills for the fabric type, underlay suggestions, color sequence optimization to minimize thread changes, bobbin thread visibility warnings.
- [ ] **AI Customer Communication** — Draft professional follow-up emails, proof approval reminders, and thank-you messages using customer history and order context. Auto-suggest upsell opportunities ("This customer ordered team jerseys last fall — spring season is coming up").
- [ ] **AI Production Scheduler** — Optimize machine assignment and job sequencing based on thread color grouping (minimize color changes across consecutive jobs), due dates, rush priorities, and machine capabilities. Suggest overnight run batches.
- [ ] **AI Pricing Optimizer** — Analyze historical pricing data to suggest competitive pricing. Flag underpriced jobs by comparing margins across similar orders. Recommend quantity break thresholds based on actual order volume patterns.
- [ ] **AI Inventory Forecasting** — Predict thread and blank consumption based on upcoming orders and historical usage. Auto-generate reorder suggestions before stock runs out. Flag slow-moving inventory.
- [ ] **AI Order Intake Enrichment** — Extend `create_order` to handle full order detail: multiple line items with design/placement/thread color per line, size breakdowns (S/M/L/XL matrix), design linking, and multi-placement orders (left chest + back). Design decision needed on whether to expand the single skill or orchestrate across multiple skills.
- [ ] **AI Image/Vision Reading** — Pass image content blocks through multimodal API (Anthropic, OpenAI) so the AI can read uploaded photos of order sheets, embroidery designs, thread charts, or handwritten notes. Requires model capability detection and content block assembly in the tool loop.

#### Advanced Reporting & Analytics (Selling Points)

- [ ] **Trend Analysis** — Revenue trends by week/month/quarter/year with year-over-year comparison. Seasonal pattern detection (busy months, slow months). Customer growth rate tracking.
- [ ] **Revenue Projections** — Forecast future revenue based on historical data, pending quotes, and seasonal trends. Show optimistic/realistic/conservative scenarios. Track projection accuracy over time.
- [ ] **Profitability Analysis** — Per-order cost tracking (thread, blanks, labor time, machine time). Identify most and least profitable customers, design types, and garment categories. Margin heatmaps.
- [ ] **Customer Lifetime Value** — Track CLV per customer. Identify at-risk customers (declining order frequency). Segment customers by value tier for targeted outreach.
- [ ] **Production Efficiency Dashboard** — Machine utilization rates, average turnaround time by order type, on-time delivery percentage, rejection/rework rates, throughput per operator.
- [ ] **Tax & Financial Reports** — Monthly/quarterly tax summary, sales by tax jurisdiction, exportable P&L statement, accounts receivable aging report.

#### Infrastructure & Integrations

- [ ] Cloud sync / remote access (PostgreSQL hosted in cloud)
- [ ] Customer portal (order status, proof approval, payments online)
- [ ] Mobile QR scan via local network (lightweight HTTP server for phones on same WiFi)
- [x] QuickBooks / accounting software export — Phase 20 complete (OAuth, sync, CSV/IIF export, AI skill)
- [ ] Multi-decoration support (screen printing, DTG, heat transfer in a single order)
- [ ] Supplier catalog integration (SanMar, S&S Activewear pricing/availability)

#### Full Inventory Management (Selling Point)

> Currently the app only tracks thread spools (brand, color, quantity, reorder alerts). This expands into a complete shop inventory system.

- [ ] **Garment/Blank Inventory** — Track blanks by style, color, size (S/M/L/XL/2XL+), and supplier. Receive stock, allocate to orders, auto-deduct on production completion. Size-run matrix view (e.g., 12 black Gildan 5000: 2S/3M/4L/2XL/1XXL).
- [ ] **Supplies & Consumables** — Track backing/stabilizer rolls (yards remaining), bobbins, needles, spray adhesive, hooping aids. Set reorder points with alerts.
- [ ] **Purchase Orders** — Create POs to suppliers (SanMar, S&S Activewear, thread vendors). Track PO status (ordered → shipped → received → invoiced). Link received goods to inventory automatically.
- [ ] **Inventory Valuation** — FIFO or average cost tracking per item. Total inventory value dashboard. Cost of goods sold calculation per order for profitability reporting.
- [ ] **Barcode/QR Scanning** — Scan garment UPC or custom bin labels to speed up receiving, picking, and cycle counts. Print shelf labels from the app.
- [ ] **Low Stock Alerts & Auto-Reorder** — Configurable minimum stock levels per item. Dashboard widget for items below threshold. Optional auto-generate PO drafts when stock hits reorder point.
- [ ] **Order Fulfillment Pick Lists** — Generate pick lists from orders showing what blanks to pull from stock, organized by bin location. Flag items that need to be ordered before production can start.
- [ ] **Waste & Shrinkage Tracking** — Log garments ruined during production (misprints, wrong size pulled, machine errors). Track shrinkage rate over time for ordering buffer calculations.
- [ ] Real-time machine monitoring (which machine runs which job, ETA, throughput)
- [ ] Photo documentation (snap photos of finished products, link to orders)
- [ ] Shopify / WooCommerce storefront integration (sync orders from online store)
- [ ] Google Business Profile integration (auto-request reviews after delivery)

---

## UI Layout (Rough Sketch)

```
┌──────────────────────────────────────────────────────────┐
│  [Logo]  Embroidery Shop Tools          [Search]  [+ New]│
├────────┬─────────────────────────────────────────────────┤
│        │                                                 │
│  Nav   │  Main Content Area                              │
│        │                                                 │
│ Dashboard│  (changes based on nav selection)              │
│ Orders   │                                               │
│ Customers│  Example: Order Detail View                   │
│ Designs  │  ┌─────────────────────────────────────┐      │
│ Invoices │  │ Order #2026-0342                     │      │
│ Reports  │  │ Customer: Acme Corp                  │      │
│        │  │ Status: [In Production ▼]             │      │
│        │  │ Due: March 25, 2026                   │      │
│ ─────  │  │                                       │      │
│ Settings│  │ Designs:                              │      │
│        │  │  ├ Acme Logo (left chest) v3 ✓        │      │
│        │  │  │  Thread: Madeira profile "std"     │      │
│        │  │  │  File: acme_lc_v3.dst              │      │
│        │  │  └ Acme Logo (back) v1 ✓              │      │
│        │  │     Thread: Madeira profile "dark"    │      │
│        │  │     File: acme_back_v1_xl.dst         │      │
│        │  │                                       │      │
│        │  │ Notes: Customer wants metallic gold...│      │
│        │  └─────────────────────────────────────────┘      │
│        │                                                 │
└────────┴─────────────────────────────────────────────────┘
```

---

## Development Approach

1. **Plan thoroughly** (this document) — get alignment before writing code
2. **Scaffold the project** — Tauri v2 + React + TypeScript + Vite + SQLite
3. **Database first** — Define schema, write migrations, seed with sample data
4. **Build one feature at a time** — Each phase is usable on its own
5. **Dogfood early** — Get it into a real shop operator's hands after Phase 1 for feedback
6. **Iterate based on real use** — Their daily workflow will reveal what matters most

### Development Principles
1. **Offline-first always** — Local and self-managed workflows must not require a Huginn-hosted service; explicitly networked integrations may require their configured provider
- **Data safety above all** — Never delete data, always back up, hash files
- **Simple UI** — Clean, uncluttered, large click targets, clear labels
- **Fast search** — The most-used feature will be "find that design from 3 months ago"
- **Portable** — The entire app + data should be movable to a new computer by copying a folder

---

## Resolved Decisions

1. **Tax handling** — User-configurable tax rate in Settings. Default: 6% (Michigan sales tax). Single rate for now; multi-rate support can be added later if needed.
2. **Legacy data** — Not a concern for initial build (several thousand files, will be imported later via custom scripts). Schema should be import-friendly (no exotic constraints that block bulk inserts).
3. **Multi-location designs** — Confirmed. Orders commonly have multiple placements (left chest + back). Already supported via multiple OrderLineItems per Order, each with its own design, placement, and thread profile.
4. **Approval workflow** — Yes, this is a significant part of the workflow. Multiple back-and-forth rounds with customers, plus "sew-outs" (test samples to verify stitch files, color selection, placement, etc. on actual garments before full production). Tracked via the DesignApproval entity.
5. **Garment sourcing** — Mixed. Sometimes customers supply their own garments, sometimes she orders blanks online. Tracked per-order via a `garment_source` field (customer_supplied / ordered) and optional supplier/cost fields.
6. **Thread inventory** — Yes, she has a wall of spools. Thread stock tracking added to Phase 3 (Production Workflow) since it directly ties to production readiness.

## Open Questions to Revisit

*All major questions resolved. Minor decisions will be made during implementation.*

---

## Current Status

| Phase | Status | Summary |
|-------|--------|---------|
| Phases 1–4 | **Done** | Core app: customers, designs, orders, invoicing, production, inventory, all QoL features |
| Phase 0: Foundation | **Done** | Repository pattern (now 19 modules), Zustand store, test suite (83 initial tests) |
| Phase 5: Auth & Multi-User | **Done** | Local auth, 3-role RBAC, user management, audit trail|
| Phase 6: AI Assistant | **Done** | Ollama/Anthropic/OpenAI providers, context-aware chat on designs & orders, conversation storage |
| Phase 7: Licensing | **Superseded** | Local licensing, feature gates and the invoice cap were later removed. |
| Phase 8: Multi-Workstation LAN | **Done** | DatabaseAdapter abstraction, PostgreSQL migrations, connection UI, data migration tool, session management, concurrent user enforcement, 96 tests |
| Phase 9: Production Hardening | **Done** | Onboarding wizard, toast system, error boundary, 122 tests. Installer/perf/docs deferred. |
| Phase 10: Bug Fixes & Polish | **Done** | Batch stock quantity input, status history user tracking, delete popup text fix, CSV export path fix, 122 tests |
| Phase 11: AI Enhancement | **Done** | Tool calling for all 3 providers, 7 AI skills, multi-round orchestration, DB access toggle, limitations blurb, 135 tests |
| Phase 13: AI Write Actions | **Done** | 5 write skills (create_order, create_quote, update_order_status, create_invoice, adjust_inventory), confirmation flow, RBAC-aware |
| Phase 14: Multi-Format Stitch Files | **Done** | PES/JEF/EXP parsers with SVG preview, unified StitchFile interface, auto-detect from file header |
| Phase 15: Built-in SMTP Email | **Done** | Rust lettre backend, SMTP settings UI, send with attachments |
| Phase 16: Cloud Backup | **Done** | S3-compatible encrypted backup, AES-256, scheduled uploads, restore from cloud |
| Phase 17: Production Analytics | **Done** | Throughput, turnaround time, machine utilization, rush analysis, on-time delivery, bottleneck ID |
| Phase 18: Automation + Mailbox | **Done** | Automation rules engine (triggers/actions), full IMAP email mailbox, compose/reply, attachment send/receive |
| Customer Finder AI | **Done** | Prospect discovery via web search, lead scoring, outreach drafting, 4 AI skills (searchProspects, lookupProspect, findProspectContact, draftOutreach) |
| Calendar | **Done** | Month/week/day views for production scheduling, calendarRepository |
| Debug Console | **Done** | Real-time debug console with AI/Customer Finder/Skill logging, category/level filters, search, JSON export |
| Defect Remediation R1–R3 | **Done** | Three CodeCartographer scans remediated; see `CHANGELOG.md` for the fixes that shipped. |
| Starter Credential Encryption | **Done** | AES-256-GCM local encryption for all vault-eligible credentials (SMTP, IMAP, AI keys, S3, backup passphrase). Resolves defects 4.3/4.4/4.5. |
| Phase 12: Advanced Reports & Export | **Done** | 5 report tabs (overview, profit, aging, tax, design popularity) + 6 production analytics tabs. CSV/Excel/PDF export on both pages. Date range filtering, scheduled monthly PDF. |
| CI/CD Pipeline | **Done** | GitHub Actions CI (tsc, vitest, vite build, cargo check, clippy) + Release workflow (cross-platform Tauri build, code signing, GitHub Release). Tauri auto-updater with UpdateChecker UI. |
| Phase 19: Customer Portal | **In Progress** | Embedded axum HTTP server, token-based access, order status/proof approval/invoice pages, mobile owner dashboard, Portal Settings UI |

**Launch target:** Single-user through mid-size shop (20 users). Core app, auth, AI (29 skills, bring-your-own provider), LAN, email (SMTP+IMAP), cloud backup, production analytics, automation, multi-format stitch files, customer finder, calendar, advanced reports, AI task planner, and the LAN customer portal are complete; QuickBooks Online sync and the hosted customer portal are deferred with the hosted companion. 438 tests across 40 files. 50 database tables.

---

## Future Roadmap (Phases 12–23+)

### Deferred: hosted services

The Huginn-operated hosted companion (managed AI with usage budgets, cloud customer-portal sync, hosted QuickBooks OAuth broker, cloud credential vault, account/billing portal) is designed and partly built but **not operated**. Its desktop surfaces are hidden behind `HOSTED_SERVICES_ENABLED`; its web frontends (account portal, customer portal) live in the proprietary companion repository with the backend. Revisit only with a real staging deployment and an explicit go/no-go; until then, community users get the same features through their own providers: S3-compatible backup storage, an AI provider of their choosing, the LAN portal, and CSV/IIF accounting export.

### Prerequisites

- ~~**CI/CD pipeline**~~ ✅ **Done** — GitHub Actions CI (lint/test/build on push/PR) + Release workflow (cross-platform Tauri build on version tags). Tauri auto-updater integrated with UpdateChecker UI component.

### Roadmap Overview

| Target | Phase | Name | Size | Primary Value |
|--------|-------|------|------|---------------|
| **Done** | 12 | Advanced Reports & Export | M | Tax reports, profit margins, PDF/Excel export |
| **Q2 2026** | 19 | Customer Portal + Mobile Dashboard | L | Self-service order status — eliminates #1 shop interruption (market research: most requested feature) |
| **Q2 2026** | NEW | AI Task Planner | L | Daily/weekly planner with AI task execution, dependencies, and sign-off — turns assistant from reactive to proactive |
| **Q3 2026** | 20 | QuickBooks Integration | M | End double-entry bookkeeping (#2 pain point per forum research) |
| **Q3 2026** | NEW | Garment Inventory & Size Matrix | M | Track blanks by style/color/size, committed stock, pick lists (gap competitors fill) |
| **Q4 2026** | 22 | E-Commerce Integration | L | Shopify/WooCommerce order auto-import (#3 requested feature) |
| **Q4 2026** | NEW | Shipping & Fulfillment Tracking | S | Tracking numbers, carrier integration, delivery confirmation emails |
| **Q1 2027** | 21 | MCP Server & API | M | Claude Desktop manages the shop via voice/chat — first in industry |
| **Q1 2027** | NEW | Multi-Decoration Support | M | Screen print, DTG, heat transfer line items — expand addressable market |
| **Q2 2027** | 23 | White Label & Advanced Mobile | M | Custom branding, phone-optimized PWA |

### Phase 12 — Advanced Reports & Export (Size: M)

**Why:** Display-only reports with no export are the weakest part of reporting. Tax season makes this urgent.

- Export reports as CSV, Excel (.xlsx), and PDF
- Profit margin report: revenue minus garment + thread cost per order/customer/month
- Aging receivables report: outstanding invoices grouped by 30/60/90+ days
- Tax summary report: taxable revenue and tax collected by period
- Design popularity report: most-ordered designs with revenue attribution
- Date range picker for all reports (replacing the current period toggle)
- Scheduled monthly PDF summary auto-saved to a reports folder

**Key files:** `src/pages/Reports.tsx`, `src/lib/repositories/reportRepository.ts`, `src/lib/csvExport.ts`

### Phase 19 — Customer Portal + Mobile Dashboard (Size: L)

**Why:** "Is my order done yet?" is the #1 interruption in an embroidery shop per forum research. A self-service portal eliminates it. Bundled with mobile dashboard (from original Phase 23) since both use the same embedded HTTP server.

- [x] Lightweight HTTP server embedded in Tauri (Rust `axum` crate) — `portal.rs`
- [x] Customer pages: order status tracker, design proof approval/rejection, invoice view — self-contained HTML served by axum
- [x] No customer login: access via unique token URL (portal_tokens table, portalRepository.ts)
- [x] LAN access opt-in: defaults to localhost-only bind, `lan_access` param enables `0.0.0.0` for LAN sharing
- [x] Design approval in portal auto-updates shop-tools (direct rusqlite write)
- [x] Phone-optimized read-only dashboard for shop owners (revenue, active orders, overdue, proofs)
- [x] Portal Settings UI in Settings page (start/stop server, port config, owner token)
- [x] Portal Link button on OrderDetail page (generates token, copies shareable URL)
- [ ] QR code on printed job sheets includes portal URL
- [~] Cloud customer portal (hosted companion, not part of this repository; see `docs/HOSTED-BOUNDARY.md`)
- [x] Push-on-change sync from desktop to cloud (`portalSync.ts`, retry queue, exponential backoff)
- [x] Proof response polling (desktop picks up customer approve/reject from cloud every 60s)
- [x] Cloud sync settings UI (enable/disable toggle, full sync button, status indicator)
- [x] Cloud portal sync contract on the desktop side
- [x] Shared types for portal sync contract (`shared/types/index.ts`)
- [~] Proof image delivery to cloud — S3 pre-signed URL integration still pending
- [x] Portal token hardening — centralized validation via `portal_tokens` table (expiry + revocation checks), CORS tightened, localhost default bind
- [x] Token expiry computation — portal tokens default to 90-day lifetime (overridable via `portal_token_lifetime_days` setting); sync snapshots populate `token_expires_at` from `portal_tokens.expires_at`
- [ ] QR code on printed job sheets includes portal URL
- [ ] Optional business branding: shop name, logo, colors on portal pages


### AI Task Planner (Size: L)

**Why:** The AI assistant is reactive — it answers questions and executes commands, but can't plan ahead or work through a queue. A task planner turns shop-tools into a proactive partner: the user says what needs doing, the AI helps prioritize and handles what it can in the background.

- [x] `tasks` table — title, status (pending/in_progress/done/cancelled/blocked), priority, assignment (user/AI), due date, scheduled date, dependencies (JSON array of blocker IDs), linked entity, AI skill + params, category, recurrence
- [x] `task_activity` table — append-only audit log of all task changes (status, assignment, AI execution, notes)
- [x] `taskRepository.ts` — full CRUD, query by date/status/assignee/category, dependency resolution, recurrence auto-creation
- [x] Task Planner page — daily view (To Do / In Progress / Done Kanban columns), weekly view (7-column grid), filter bar (status/assignee/category), quick-add input
- [x] Task detail panel — slide-out with all fields, dependency display, linked entity navigation, AI execution result, activity timeline
- [x] 4 new AI skills: `browse_tasks` (read), `create_task` (write), `update_task` (write), `plan_day` (analysis) → 28 total
- [x] AI background runner (`taskRunner.ts`) — `setInterval`-based processor for AI-assigned tasks, reuses existing agent/skill infrastructure, pauses on write skill confirmation
- [x] Auto-suggest via `plan_day` skill: scans overdue orders, overdue invoices, low stock thread, and generates prioritized suggestions
- [x] Recurrence support: daily/weekly/monthly, auto-creates next instance on completion with date advancement
- [x] Dependency blocking: tasks with unfinished blockers show as blocked, auto-unblock when dependencies complete via `checkAndUnblockDependents`
- [x] Sidebar nav item, keyboard shortcut `g+k` (Go to Tasks), `animate-slide-in` CSS for detail panel
- [~] "Plan my day" button on planner page — skill works via AI chat, dedicated UI button still pending
- [ ] Drag-to-reschedule in weekly view
- [ ] AI suggestion tray on planner page (auto-suggested tasks from data)
- [ ] Badge count on nav item (tasks due today)

**Design doc:** `docs/TASK-PLANNER-DESIGN.md`

### Phase 20 — QuickBooks Integration (Size: M)

Local QuickBooks export ships in the desktop app (`src/pages/QuickBooksSettings.tsx`, `src/lib/qbExport.ts`). Live QuickBooks Online sync depends on the optional hosted companion and is not part of the community release.

### Phase 21 — MCP Server & API Access (Size: M)

**Why:** MCP is the standard for AI tool integration. shop-tools as an MCP server means Claude Desktop or custom agents can manage the shop via voice/chat — first in the industry.

- MCP server exposing shop data and actions as tools (reuse `SkillDefinition` interface)
- JSON-RPC transport over local HTTP (reuse Phase 19 server)
- REST API alongside MCP for programmatic access
- API key authentication with management UI
- Rate limiting and audit logging


### Phase 22 — E-Commerce Integration (Size: L)

**Why:** Many shops receive orders through Shopify or WooCommerce. Manual re-entry is error-prone.

- Shopify integration: OAuth app, auto-import orders, sync status back
- WooCommerce integration: REST API with consumer key/secret
- Order mapping: line items → shop-tools fields via SKU
- Customer auto-creation from e-commerce orders
- Two-way status sync


### Phase 23 — White Label & Advanced Mobile (Size: M)

**Why:** Custom branding lets shops and resellers present the app under their own name. Advanced mobile features extend Phase 19.

- White label: custom app name, logo, color scheme
- White label config in Settings; affects login, sidebar, print headers, portal, email footers
- Native-feel PWA for mobile
- ~~Optional remote access via Cloudflare Tunnel or Tailscale~~ — dropped as the active plan; remote customer access is delivered via cloud push-sync to the customer portal SPA instead. Tailscale remains an option for operator/LAN admin use.


### New Phases (from Market Research)

**Garment Inventory & Size Matrix (Size: M)**
- Track blank garments by style/color/size
- Committed stock (allocated to orders) vs. available
- Pick lists for production
- Build on existing supplies/PO infrastructure

**Shipping & Fulfillment Tracking (Size: S)**
- Tracking numbers per order
- Carrier integration (USPS, UPS, FedEx basic)
- Delivery confirmation emails via automation rules
- Completes the order lifecycle

**Multi-Decoration Support (Size: M)**
- Expand beyond embroidery-only: screen print, DTG, heat transfer
- Decoration type per line item (already partially supported via `decoration_type` field)
- Decoration-specific pricing (screen print setup fees, DTG per-color pricing)
- Expands addressable market significantly

### Phase 24 — Web / LAN Browser Access (Size: M)

**Why:** Multi-workstation shops need Tauri installed on every machine. An Axum web server mode allows any LAN device to access shop-tools via browser — no install needed on production floor tablets/kiosks.

- `shop-tools-server` Axum binary crate (mirrors Tauri commands as HTTP routes)
- Transport abstraction dispatches to Tauri invoke() or HTTP fetch() based on runtime
- Same React frontend serves both modes — zero conditional logic in pages
- Docker Compose deployment (Axum + PostgreSQL + Nginx)

**Trigger:** Build when a shop needs multi-workstation access without per-machine installs.

### Phase 25 — AI-Powered Data Import (Size: L)

**Why:** Customers switching from DecoNetwork, Printavo, or spreadsheets face painful manual data migration. Claude Opus analyzes source data and maps it to shop-tools's schema automatically.

- Upload source data (CSV, Excel, database exports) + process description
- AI generates field mapping with confidence scores, user reviews preview
- Reusable conversion templates (per-customer and shared across platform)
- Pre-built templates for popular platforms (DecoNetwork, Printavo, InkSoft)
- Incremental import, conflict resolution, import history with rollback


### Backlog (from Market Research)

- Virtual mockup generator — overlay design on garment photo templates
- AI production scheduler — optimize job sequencing by thread color grouping
- Supplier catalog integration — SanMar/S&S Activewear live pricing
- Company store builder — branded portals for corporate clients
- Google review solicitation — auto-request reviews after delivery
- Late payment auto-reminders — aging-based reminder emails (automation rule template)
- Batch/bulk order import — upload CSV of orders
