import Database from "@tauri-apps/plugin-sql";
import { requireSettledRestore } from "./restoreGuard";
import type { DatabaseAdapter, DbExecResult, DbConnectionConfig, DbBackend } from "./databaseAdapter";
import { translateSqlToPostgres, buildPostgresUrl, getDefaultConfig, DB_FILENAME } from "./databaseAdapter";

// ---------------------------------------------------------------------------
// Active adapter (module-level singleton)
// ---------------------------------------------------------------------------
let activeAdapter: DatabaseAdapter | null = null;
let activeConfig: DbConnectionConfig = getDefaultConfig();

export function getActiveBackend(): DbBackend {
  return activeConfig.backend;
}

export function getActiveConfig(): DbConnectionConfig {
  return { ...activeConfig };
}

export async function closeDatabase(): Promise<void> {
  requireSettledRestore();
  if (activeAdapter) {
    await activeAdapter.disconnect();
    activeAdapter = null;
  }
}

/**
 * Initialize with a specific config. Must be called before first query
 * if using PostgreSQL. For SQLite (default), auto-initializes on first use.
 */
export async function initDatabase(config?: DbConnectionConfig): Promise<void> {
  await closeDatabase();
  activeConfig = config ?? getDefaultConfig();
  await getAdapter();
}

async function getAdapter(): Promise<DatabaseAdapter> {
  requireSettledRestore();
  if (!activeAdapter) {
    const adapter = activeConfig.backend === "postgres"
      ? new PostgresAdapter(activeConfig)
      : new SqliteAdapter(activeConfig.sqlitePath ?? `sqlite:${DB_FILENAME}`);
    await adapter.connect();
    await adapter.runMigrations();
    activeAdapter = adapter;
  }
  return activeAdapter;
}

// ---------------------------------------------------------------------------
// SQLite Adapter
// ---------------------------------------------------------------------------
class SqliteAdapter implements DatabaseAdapter {
  backend: DbBackend = "sqlite";
  private db: Database | null = null;
  private connectionString: string;

  constructor(connectionString: string) {
    this.connectionString = connectionString;
  }

  async connect(): Promise<void> {
    this.db = await Database.load(this.connectionString);
  }

  async disconnect(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
    }
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (!this.db) throw new Error("SQLite not connected");
    return this.db.select<T[]>(sql, params);
  }

  async execute(sql: string, params: unknown[] = []): Promise<DbExecResult> {
    if (!this.db) throw new Error("SQLite not connected");
    const result = await this.db.execute(sql, params);
    return { rowsAffected: result.rowsAffected, lastInsertId: result.lastInsertId ?? 0 };
  }

  async runMigrations(): Promise<void> {
    if (!this.db) throw new Error("SQLite not connected");
    await runSqliteMigrations(this.db);
  }
}

// ---------------------------------------------------------------------------
// PostgreSQL Adapter
// ---------------------------------------------------------------------------
class PostgresAdapter implements DatabaseAdapter {
  backend: DbBackend = "postgres";
  private db: Database | null = null;
  private config: DbConnectionConfig;

  constructor(config: DbConnectionConfig) {
    this.config = config;
  }

  async connect(): Promise<void> {
    const url = buildPostgresUrl(this.config);
    this.db = await Database.load(url);
  }

  async disconnect(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
    }
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (!this.db) throw new Error("PostgreSQL not connected");
    const translated = translateSqlToPostgres(sql);
    return this.db.select<T[]>(translated, params);
  }

  async execute(sql: string, params: unknown[] = []): Promise<DbExecResult> {
    if (!this.db) throw new Error("PostgreSQL not connected");
    const translated = translateSqlToPostgres(sql);
    const result = await this.db.execute(translated, params);
    return { rowsAffected: result.rowsAffected, lastInsertId: result.lastInsertId ?? 0 };
  }

  async runMigrations(): Promise<void> {
    if (!this.db) throw new Error("PostgreSQL not connected");
    await runPostgresMigrations(this.db);
  }
}

// ---------------------------------------------------------------------------
// Public API (unchanged interface for repositories)
// ---------------------------------------------------------------------------
/**
 * Legacy API — initializes the database adapter and returns a Database handle.
 * Prefer using query() and execute() directly instead of getDb().
 * @deprecated Use query() and execute() from this module instead.
 */
export async function getDb(): Promise<Database> {
  const adapter = await getAdapter();
  // Access the underlying Database for legacy callers.
  // The adapter is guaranteed to be connected after getAdapter() succeeds,
  // so adapter.db is non-null here.
  const db = (adapter as any).db as Database | null;
  if (!db) {
    throw new Error("Database adapter connected but underlying database handle is null. Use query()/execute() instead of getDb().");
  }
  return db;
}

export async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const adapter = await getAdapter();
  return adapter.query<T>(sql, params);
}

export async function execute(sql: string, params: unknown[] = []): Promise<DbExecResult> {
  const adapter = await getAdapter();
  return adapter.execute(sql, params);
}

// ---------------------------------------------------------------------------
// SQLite Migrations (existing — unchanged)
// ---------------------------------------------------------------------------
async function runSqliteMigrations(db: Database): Promise<void> {
  await db.execute("PRAGMA journal_mode=WAL");
  await db.execute("PRAGMA foreign_keys=ON");

  await db.execute(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      company TEXT,
      email TEXT,
      phone TEXT,
      address TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS designs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      customer_id INTEGER REFERENCES customers(id),
      description TEXT,
      placement TEXT,
      width_inches REAL,
      height_inches REAL,
      stitch_count INTEGER,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','in_revision','approved','production_ready')),
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS design_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_id INTEGER NOT NULL REFERENCES designs(id),
      version_number INTEGER NOT NULL,
      label TEXT,
      is_production_ready INTEGER NOT NULL DEFAULT 0,
      change_notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS design_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_format TEXT NOT NULL,
      file_hash TEXT,
      variant_label TEXT,
      notes TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS thread_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      variant_label TEXT,
      name TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS thread_colors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_profile_id INTEGER NOT NULL REFERENCES thread_profiles(id),
      needle_position INTEGER NOT NULL,
      color_name TEXT NOT NULL,
      color_code TEXT,
      thread_brand TEXT,
      hex_color TEXT,
      notes TEXT
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS design_approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'pending_review' CHECK(status IN ('pending_review','revision_requested','approved','rejected')),
      sent_date TEXT,
      response_date TEXT,
      customer_feedback TEXT,
      proof_file_path TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS sew_outs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      order_id INTEGER REFERENCES orders(id),
      thread_profile_id INTEGER REFERENCES thread_profiles(id),
      design_file_id INTEGER REFERENCES design_files(id),
      garment_description TEXT,
      result TEXT NOT NULL DEFAULT 'pass' CHECK(result IN ('pass','fail','needs_adjustment')),
      notes TEXT,
      photo_path TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS thread_spools (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_brand TEXT NOT NULL,
      color_code TEXT NOT NULL,
      color_name TEXT NOT NULL,
      hex_color TEXT,
      quantity_on_hand INTEGER NOT NULL DEFAULT 0,
      minimum_stock INTEGER NOT NULL DEFAULT 1,
      spool_size TEXT,
      cost_per_spool REAL,
      supplier TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'quote' CHECK(status IN ('quote','approved','in_production','completed','delivered','cancelled')),
      order_date TEXT NOT NULL DEFAULT (date('now')),
      due_date TEXT,
      garment_type TEXT,
      garment_color TEXT,
      garment_brand_style TEXT,
      garment_source TEXT CHECK(garment_source IN ('customer_supplied','ordered')),
      garment_supplier TEXT,
      garment_cost REAL,
      quantity INTEGER NOT NULL DEFAULT 1,
      price_per_unit REAL,
      total_price REAL,
      rush INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS order_line_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      design_id INTEGER REFERENCES designs(id),
      design_version_id INTEGER REFERENCES design_versions(id),
      design_file_id INTEGER REFERENCES design_files(id),
      thread_profile_id INTEGER REFERENCES thread_profiles(id),
      placement TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL,
      notes TEXT
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      order_id INTEGER REFERENCES orders(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sent','paid','overdue','cancelled')),
      subtotal REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0.06,
      tax_amount REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      issue_date TEXT,
      due_date TEXT,
      paid_date TEXT,
      payment_method TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS invoice_line_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      description TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL DEFAULT 0
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

  // Images table (polymorphic: designs, sew-outs)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('design', 'sew_out')),
      entity_id INTEGER NOT NULL,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_hash TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Pricing templates for the pricing calculator
  await db.execute(`
    CREATE TABLE IF NOT EXISTS pricing_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      base_price REAL NOT NULL DEFAULT 0,
      price_per_1k_stitches REAL NOT NULL DEFAULT 0,
      color_change_fee REAL NOT NULL DEFAULT 0,
      min_price REAL NOT NULL DEFAULT 0,
      quantity_breaks TEXT NOT NULL DEFAULT '[]',
      placement_fees TEXT NOT NULL DEFAULT '{}',
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Status change audit log
  await db.execute(`
    CREATE TABLE IF NOT EXISTS status_changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('order','invoice','design','design_approval')),
      entity_id INTEGER NOT NULL,
      old_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      changed_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Email templates (one per template_type, editable by user)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS email_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      template_type TEXT NOT NULL UNIQUE,
      subject_template TEXT NOT NULL DEFAULT '',
      body_template TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const emailDefaults: [string, string, string, string][] = [
    [
      "proof_request",
      "Proof Request",
      "Design Proof: {{design_name}} ({{version}})",
      "Hi {{customer_name}},\n\nPlease find attached the design proof for \"{{design_name}}\" ({{version}}).\n\nPlease review and let us know if you'd like to:\n- Approve the design as-is\n- Request revisions (please describe what changes you'd like)\n\nWe look forward to hearing from you!\n\n{{business_signature}}",
    ],
    [
      "approval_confirmed",
      "Approval Confirmed",
      "Design Approved: {{design_name}}",
      "Hi {{customer_name}},\n\nThank you for approving \"{{design_name}}\" ({{version}})!\n\nWe will proceed with production and will keep you updated on the progress.\n\n{{business_signature}}",
    ],
    [
      "revision_request",
      "Revision Requested",
      "Revision Requested: {{design_name}}",
      "Hi {{customer_name}},\n\nThank you for your feedback on \"{{design_name}}\" ({{version}}).\n\nWe've received your revision request and will get to work on the changes. We'll send you an updated proof when it's ready.\n\nIf you have any questions in the meantime, please don't hesitate to reach out.\n\n{{business_signature}}",
    ],
    [
      "order_status_quote",
      "Order Status: Quote Ready",
      "Order {{order_number}} — Quote Ready",
      "Hi {{customer_name}},\n\nWe've prepared a quote for your order {{order_number}}. Please review it at your convenience.\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}",
    ],
    [
      "order_status_approved",
      "Order Status: Approved",
      "Order {{order_number}} — Order Approved",
      "Hi {{customer_name}},\n\nGreat news! Your order {{order_number}} has been approved and will be moving to production soon.\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}",
    ],
    [
      "order_status_in_production",
      "Order Status: In Production",
      "Order {{order_number}} — In Production",
      "Hi {{customer_name}},\n\nYour order {{order_number}} is now in production! We'll let you know when it's complete.\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}",
    ],
    [
      "order_status_completed",
      "Order Status: Complete",
      "Order {{order_number}} — Order Complete",
      "Hi {{customer_name}},\n\nYour order {{order_number}} is complete and ready for pickup/delivery!\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}",
    ],
    [
      "order_status_delivered",
      "Order Status: Delivered",
      "Order {{order_number}} — Order Delivered",
      "Hi {{customer_name}},\n\nYour order {{order_number}} has been delivered. Thank you for your business!\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}",
    ],
  ];

  for (const [type, name, subject, body] of emailDefaults) {
    await db.execute(
      "INSERT OR IGNORE INTO email_templates (template_type, name, subject_template, body_template) VALUES ($1, $2, $3, $4)",
      [type, name, subject, body]
    );
  }

  // Backfill sew_out photos into images table
  try {
    await db.execute(`
      INSERT INTO images (entity_type, entity_id, file_name, file_path, is_primary)
        SELECT 'sew_out', id, 'photo', photo_path, 1
        FROM sew_outs WHERE photo_path IS NOT NULL AND photo_path != ''
        AND id NOT IN (SELECT entity_id FROM images WHERE entity_type = 'sew_out')
    `);
  } catch {
    // Already backfilled or no data
  }

  // Phase 3 migrations: add machine_assignment to orders
  try {
    await db.execute("ALTER TABLE orders ADD COLUMN machine_assignment TEXT");
  } catch {
    // Column already exists
  }

  // Phase 4 migrations: add pantone_code to thread tables
  try {
    await db.execute("ALTER TABLE thread_colors ADD COLUMN pantone_code TEXT");
  } catch {
    // Column already exists
  }
  try {
    await db.execute("ALTER TABLE thread_spools ADD COLUMN pantone_code TEXT");
  } catch {
    // Column already exists
  }

  // Phase 4 migrations: appliqué support
  try {
    await db.execute("ALTER TABLE designs ADD COLUMN decoration_type TEXT NOT NULL DEFAULT 'embroidery'");
  } catch { /* Column already exists */ }
  try {
    await db.execute("ALTER TABLE designs ADD COLUMN applique_type TEXT");
  } catch { /* Column already exists */ }
  try {
    await db.execute("ALTER TABLE designs ADD COLUMN applique_material TEXT");
  } catch { /* Column already exists */ }
  try {
    await db.execute("ALTER TABLE designs ADD COLUMN applique_colors TEXT");
  } catch { /* Column already exists */ }
  try {
    await db.execute("ALTER TABLE order_line_items ADD COLUMN decoration_type TEXT DEFAULT 'embroidery'");
  } catch { /* Column already exists */ }
  try {
    await db.execute("ALTER TABLE order_line_items ADD COLUMN applique_type TEXT");
  } catch { /* Column already exists */ }
  try {
    await db.execute("ALTER TABLE order_line_items ADD COLUMN applique_material TEXT");
  } catch { /* Column already exists */ }
  try {
    await db.execute("ALTER TABLE pricing_templates ADD COLUMN applique_pricing TEXT NOT NULL DEFAULT '{}'");
  } catch { /* Column already exists */ }

  // Phase 4 migrations: real embroidery pricing model
  try { await db.execute("ALTER TABLE pricing_templates ADD COLUMN stitch_threshold REAL NOT NULL DEFAULT 7000"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE pricing_templates ADD COLUMN overage_rate_per_1k REAL NOT NULL DEFAULT 0.45"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE pricing_templates ADD COLUMN hat_base_price REAL NOT NULL DEFAULT 5.50"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE pricing_templates ADD COLUMN puff_surcharge REAL NOT NULL DEFAULT 2.00"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE pricing_templates ADD COLUMN specialty_garment_surcharge REAL NOT NULL DEFAULT 0.50"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE pricing_templates ADD COLUMN tag_line_fee REAL NOT NULL DEFAULT 2.75"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE pricing_templates ADD COLUMN individual_name_fee REAL NOT NULL DEFAULT 10.00"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE pricing_templates ADD COLUMN rebagging_fee REAL NOT NULL DEFAULT 0.50"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE pricing_templates ADD COLUMN special_thread_fee REAL NOT NULL DEFAULT 3.00"); } catch { /* exists */ }

  // Phase 4 migrations: invoice card processing fee
  try { await db.execute("ALTER TABLE invoices ADD COLUMN card_fee_rate REAL NOT NULL DEFAULT 0"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE invoices ADD COLUMN card_fee_amount REAL NOT NULL DEFAULT 0"); } catch { /* exists */ }

  // Auth & Multi-User: users table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'operator' CHECK(role IN ('owner','manager','operator')),
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Auth & Multi-User: audit columns on existing tables
  try { await db.execute("ALTER TABLE orders ADD COLUMN created_by INTEGER REFERENCES users(id)"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE invoices ADD COLUMN created_by INTEGER REFERENCES users(id)"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE designs ADD COLUMN created_by INTEGER REFERENCES users(id)"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE status_changes ADD COLUMN user_id INTEGER REFERENCES users(id)"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE users ADD COLUMN password_hint TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0"); } catch { /* exists */ }

  // Phase 5: AI conversations and messages
  await db.execute(`
    CREATE TABLE IF NOT EXISTS ai_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT,
      entity_id INTEGER,
      title TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS ai_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id),
      role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
      content TEXT NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Phase 8: workstation sessions for concurrent user tracking
  await db.execute(`
    CREATE TABLE IF NOT EXISTS workstation_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      workstation_name TEXT NOT NULL,
      session_token TEXT NOT NULL UNIQUE,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_heartbeat TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT
    )
  `);

  // Seed default settings
  const defaults: [string, string][] = [
    ["business_name", ""],
    ["business_address", ""],
    ["business_phone", ""],
    ["business_email", ""],
    ["default_tax_rate", "0.06"],
    ["invoice_number_prefix", "INV-"],
    ["order_number_prefix", ""],
    ["machine_names", "Machine 1,Machine 2"],
    ["theme", "dark"],
    ["card_processing_fee_rate", "0"],
    ["payment_window_days", "15"],
    ["late_fee_amount", "15"],
    ["ai_provider", ""],
    ["ai_ollama_endpoint", "http://localhost:11434"],
    ["ai_ollama_model", ""],
    ["ai_ollama_api_key", ""],
    ["ai_anthropic_key", ""],
    ["ai_anthropic_model", "claude-sonnet-4-6"],
    ["ai_openai_key", ""],
    ["ai_openai_model", "gpt-4o"],
    ["db_backend", "sqlite"],
    ["db_pg_host", ""],
    ["db_pg_port", "5432"],
    ["db_pg_database", "aimbroidery"],
    ["db_pg_user", "aimbroidery"],
    ["db_pg_password", ""],
  ];

  for (const [key, value] of defaults) {
    await db.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ($1, $2)",
      [key, value]
    );
  }

  // Phase 9: soft-delete (trash) support
  try { await db.execute("ALTER TABLE orders ADD COLUMN deleted_at TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE customers ADD COLUMN deleted_at TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE designs ADD COLUMN deleted_at TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE invoices ADD COLUMN deleted_at TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE thread_spools ADD COLUMN deleted_at TEXT"); } catch { /* exists */ }

  // Default setting for trash auto-purge
  await db.execute(
    "INSERT OR IGNORE INTO settings (key, value) VALUES ($1, $2)",
    ["trash_auto_purge_days", "30"]
  );

  // Phase 10: Enhanced inventory management
  await db.execute(`
    CREATE TABLE IF NOT EXISTS inventory_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_spool_id INTEGER REFERENCES thread_spools(id),
      supply_id INTEGER,
      transaction_type TEXT NOT NULL CHECK(transaction_type IN (
        'production_use', 'manual_adjustment', 'received_shipment',
        'waste_breakage', 'initial_stock', 'return', 'correction'
      )),
      quantity_change INTEGER NOT NULL,
      quantity_after INTEGER NOT NULL,
      reference_type TEXT,
      reference_id INTEGER,
      stitch_count_basis INTEGER,
      meters_consumed REAL,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS supplies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL CHECK(category IN (
        'stabilizer', 'bobbin', 'needle', 'applique_material', 'blank_garment', 'other'
      )),
      name TEXT NOT NULL,
      brand TEXT,
      sku TEXT,
      variant TEXT,
      quantity_on_hand REAL NOT NULL DEFAULT 0,
      minimum_stock REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'each',
      cost_per_unit REAL,
      supplier TEXT,
      notes TEXT,
      deleted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_number TEXT NOT NULL,
      supplier TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ordered', 'partial', 'received', 'cancelled')),
      order_date TEXT,
      expected_date TEXT,
      received_date TEXT,
      notes TEXT,
      total_cost REAL NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
      thread_spool_id INTEGER REFERENCES thread_spools(id),
      supply_id INTEGER REFERENCES supplies(id),
      quantity_ordered INTEGER NOT NULL,
      quantity_received INTEGER NOT NULL DEFAULT 0,
      unit_cost REAL,
      notes TEXT
    )
  `);

  // Inventory management settings
  const inventoryDefaults: [string, string][] = [
    ["thread_consumption_rate_per_1k", "5.0"],
    ["bobbin_consumption_rate_per_1k", "2.3"],
    ["thread_waste_factor", "0.12"],
    ["auto_deduct_on_complete", "true"],
    ["default_spool_size_meters", "1000"],
  ];
  for (const [key, value] of inventoryDefaults) {
    await db.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ($1, $2)",
      [key, value]
    );
  }

  // Phase 11: Custom line items (description for non-design items)
  try { await db.execute("ALTER TABLE order_line_items ADD COLUMN description TEXT"); } catch { /* exists */ }

  // Phase 11: Job expenses for tracking costs assigned to orders
  await db.execute(`
    CREATE TABLE IF NOT EXISTS job_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      description TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'other' CHECK(category IN (
        'applique_material', 'blank_garment', 'outsource', 'shipping', 'supplies', 'other'
      )),
      quantity REAL NOT NULL DEFAULT 1,
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      supplier TEXT,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Create FTS virtual tables for search
  await db.execute(`
    CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
      entity_type,
      entity_id,
      title,
      body,
      content='',
      contentless_delete=1
    )
  `);

  // Phase 15: Built-in SMTP email — outbound email log
  await db.execute(`
    CREATE TABLE IF NOT EXISTS email_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      template_type TEXT,
      entity_type TEXT,
      entity_id INTEGER,
      status TEXT NOT NULL DEFAULT 'sent' CHECK(status IN ('sent','failed')),
      error_message TEXT,
      sent_by INTEGER REFERENCES users(id),
      sent_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Phase 15: SMTP settings defaults
  const smtpDefaults: [string, string][] = [
    ["smtp_host", ""],
    ["smtp_port", "587"],
    ["smtp_username", ""],
    ["smtp_password", ""],
    ["smtp_tls", "starttls"],
    ["smtp_from_name", ""],
    ["smtp_from_email", ""],
  ];
  for (const [key, value] of smtpDefaults) {
    await db.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ($1, $2)",
      [key, value]
    );
  }

  // Phase 16: Cloud backup settings defaults
  const cloudDefaults: [string, string][] = [
    ["cloud_backup_endpoint", ""],
    ["cloud_backup_region", "us-east-1"],
    ["cloud_backup_bucket", ""],
    ["cloud_backup_access_key", ""],
    ["cloud_backup_secret_key", ""],
    ["cloud_backup_passphrase", ""],
    ["cloud_backup_schedule", "manual"],
    ["cloud_backup_last_time", ""],
  ];
  for (const [key, value] of cloudDefaults) {
    await db.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ($1, $2)",
      [key, value]
    );
  }

  // Phase 16: Cloud backup history log
  await db.execute(`
    CREATE TABLE IF NOT EXISTS cloud_backup_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      object_key TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success','failed')),
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Phase 18: Automation rules engine
  await db.execute(`
    CREATE TABLE IF NOT EXISTS automation_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL,
      trigger_entity TEXT,
      trigger_filter TEXT NOT NULL DEFAULT '{}',
      action_type TEXT NOT NULL,
      action_payload TEXT NOT NULL DEFAULT '{}',
      cooldown_minutes INTEGER NOT NULL DEFAULT 60,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS automation_executions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_id INTEGER NOT NULL REFERENCES automation_rules(id),
      entity_type TEXT,
      entity_id INTEGER,
      status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success','failed','skipped')),
      result TEXT,
      executed_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Phase 18: Mailbox cache + drafts
  await db.execute(`
    CREATE TABLE IF NOT EXISTS mailbox_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid INTEGER NOT NULL,
      folder TEXT NOT NULL DEFAULT 'INBOX',
      from_address TEXT,
      from_name TEXT,
      to_address TEXT,
      subject TEXT,
      date TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      has_attachments INTEGER NOT NULL DEFAULT 0,
      snippet TEXT,
      cached_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(uid, folder)
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS email_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      to_address TEXT,
      to_name TEXT,
      subject TEXT,
      body TEXT,
      reply_to_uid INTEGER,
      reply_to_folder TEXT,
      attachments_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Phase 18: IMAP settings defaults
  const imapDefaults: [string, string][] = [
    ["imap_host", ""],
    ["imap_port", "993"],
    ["imap_username", ""],
    ["imap_password", ""],
    ["imap_tls", "true"],
  ];
  for (const [key, value] of imapDefaults) {
    await db.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ($1, $2)",
      [key, value]
    );
  }

  // ---------------------------------------------------------------------------
  // Phase 19: AI Customer Finder (Prospecting / CRM Pipeline)
  // ---------------------------------------------------------------------------

  await db.execute(`
    CREATE TABLE IF NOT EXISTS prospect_searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      search_query TEXT NOT NULL,
      location TEXT,
      radius_miles INTEGER,
      search_provider TEXT,
      result_count INTEGER NOT NULL DEFAULT 0,
      raw_results TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS prospects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'other',
      location TEXT,
      description TEXT,
      event_name TEXT,
      event_date TEXT,
      website TEXT,
      source TEXT,
      search_query TEXT,
      search_id INTEGER REFERENCES prospect_searches(id),
      status TEXT NOT NULL DEFAULT 'new',
      notes TEXT,
      customer_id INTEGER REFERENCES customers(id),
      created_by INTEGER REFERENCES users(id),
      deleted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS prospect_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      title TEXT,
      email TEXT,
      phone TEXT,
      source TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS prospect_outreach (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      contact_id INTEGER REFERENCES prospect_contacts(id),
      outreach_type TEXT NOT NULL DEFAULT 'email',
      subject TEXT,
      body TEXT,
      status TEXT NOT NULL DEFAULT 'drafted',
      email_log_id INTEGER REFERENCES email_log(id),
      sent_at TEXT,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Add calendar_feed_url column to prospects (safe to run multiple times)
  try {
    await db.execute("ALTER TABLE prospects ADD COLUMN calendar_feed_url TEXT");
  } catch {
    // Column already exists — ignore
  }

  // Web search settings defaults
  const webSearchDefaults: [string, string][] = [
    ["web_search_provider", ""],
    ["web_search_api_key", ""],
    ["web_search_engine_id", ""],
  ];
  for (const [key, value] of webSearchDefaults) {
    await db.execute(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ($1, $2)",
      [key, value]
    );
  }

  // Phase 20: Full Calendar with custom events
  await db.execute(`
    CREATE TABLE IF NOT EXISTS calendar_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      event_date TEXT NOT NULL,
      event_end_date TEXT,
      event_time TEXT,
      event_end_time TEXT,
      all_day INTEGER NOT NULL DEFAULT 1,
      color TEXT NOT NULL DEFAULT 'blue',
      category TEXT NOT NULL DEFAULT 'custom' CHECK(category IN ('custom','reminder','deadline','meeting','other')),
      recurrence TEXT,
      linked_entity_type TEXT,
      linked_entity_id INTEGER,
      created_by INTEGER REFERENCES users(id),
      deleted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Phase 19: Customer Portal — token-based access for customers + owner dashboard
  await db.execute(`
    CREATE TABLE IF NOT EXISTS portal_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('order','invoice','proof','dashboard')),
      entity_id INTEGER,
      expires_at TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Add portal_token to orders for direct order status lookup
  try { await db.execute("ALTER TABLE orders ADD COLUMN portal_token TEXT"); } catch { /* exists */ }
  // Add portal_token to invoices for customer invoice view
  try { await db.execute("ALTER TABLE invoices ADD COLUMN portal_token TEXT"); } catch { /* exists */ }
  // Add portal_token to design_approvals for proof approval flow
  try { await db.execute("ALTER TABLE design_approvals ADD COLUMN portal_token TEXT"); } catch { /* exists */ }

  // Portal settings defaults
  try {
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('portal_enabled', 'false')`);
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('portal_port', '3847')`);
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('portal_shop_name', '')`);
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('portal_owner_token', '')`);
    // SHA-256 hex of portal_owner_token. See portalRepository.getOrCreateDashboardToken.
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('portal_owner_token_hash', '')`);
  } catch { /* exists */ }

  // ---------------------------------------------------------------------------
  // Task Planner
  // ---------------------------------------------------------------------------
  await db.execute(`
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending','in_progress','done','cancelled','blocked')),
      priority TEXT NOT NULL DEFAULT 'normal'
        CHECK(priority IN ('low','normal','high','urgent')),
      assigned_to TEXT NOT NULL DEFAULT 'user'
        CHECK(assigned_to IN ('user','ai')),
      assigned_user_id INTEGER REFERENCES users(id),
      due_date TEXT,
      due_time TEXT,
      scheduled_date TEXT,
      recurrence TEXT CHECK(recurrence IN ('daily','weekly','monthly') OR recurrence IS NULL),
      recurrence_end_date TEXT,
      blocked_by TEXT DEFAULT '[]',
      linked_entity_type TEXT,
      linked_entity_id INTEGER,
      ai_skill TEXT,
      ai_params TEXT DEFAULT '{}',
      ai_result TEXT,
      ai_executed_at TEXT,
      category TEXT NOT NULL DEFAULT 'general'
        CHECK(category IN ('general','production','follow_up','restock','billing','prospecting','admin')),
      completed_at TEXT,
      completed_by TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS task_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id),
      action TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      performed_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Task planner settings defaults
  try {
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('task_ai_runner_enabled', 'true')`);
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('task_ai_runner_interval', '5')`);
  } catch { /* exists */ }

  // Session manager: lightweight SQL index for fast lookups (JSONL files are source of truth)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS ai_session_index (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL UNIQUE,
      session_file TEXT NOT NULL,
      entity_type TEXT,
      entity_id INTEGER,
      title TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      message_count INTEGER DEFAULT 0,
      last_model TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  // Feature flag: controls whether the new JSONL session storage is active.
  // Enabled by default — provides full conversation resume, branching, compaction, and HTML export.
  try {
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('ai_use_session_manager', 'true')`);
  } catch { /* exists */ }

  // Auto-compaction defaults
  try {
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('ai_compaction_enabled', 'true')`);
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('ai_compaction_reserve_tokens', '16384')`);
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('ai_compaction_keep_recent', '20000')`);
  } catch { /* exists */ }

  // Mark old conversations as migrated (one-time migration flag)
  try {
    await db.execute("ALTER TABLE ai_conversations ADD COLUMN migrated_at TEXT");
  } catch { /* Column already exists */ }
}

// ---------------------------------------------------------------------------
// PostgreSQL Migrations (same schema, PostgreSQL DDL)
// ---------------------------------------------------------------------------
async function runPostgresMigrations(db: Database): Promise<void> {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS customers (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      company TEXT,
      email TEXT,
      phone TEXT,
      address TEXT,
      notes TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS designs (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      customer_id INTEGER REFERENCES customers(id),
      description TEXT,
      placement TEXT,
      width_inches REAL,
      height_inches REAL,
      stitch_count INTEGER,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','in_revision','approved','production_ready')),
      notes TEXT,
      decoration_type TEXT NOT NULL DEFAULT 'embroidery',
      applique_type TEXT,
      applique_material TEXT,
      applique_colors TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS design_versions (
      id SERIAL PRIMARY KEY,
      design_id INTEGER NOT NULL REFERENCES designs(id),
      version_number INTEGER NOT NULL,
      label TEXT,
      is_production_ready INTEGER NOT NULL DEFAULT 0,
      change_notes TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS design_files (
      id SERIAL PRIMARY KEY,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_format TEXT NOT NULL,
      file_hash TEXT,
      variant_label TEXT,
      notes TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS thread_profiles (
      id SERIAL PRIMARY KEY,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      variant_label TEXT,
      name TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS thread_colors (
      id SERIAL PRIMARY KEY,
      thread_profile_id INTEGER NOT NULL REFERENCES thread_profiles(id),
      needle_position INTEGER NOT NULL,
      color_name TEXT NOT NULL,
      color_code TEXT,
      thread_brand TEXT,
      hex_color TEXT,
      notes TEXT,
      pantone_code TEXT
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS design_approvals (
      id SERIAL PRIMARY KEY,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'pending_review' CHECK(status IN ('pending_review','revision_requested','approved','rejected')),
      sent_date TEXT,
      response_date TEXT,
      customer_feedback TEXT,
      proof_file_path TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS thread_spools (
      id SERIAL PRIMARY KEY,
      thread_brand TEXT NOT NULL,
      color_code TEXT NOT NULL,
      color_name TEXT NOT NULL,
      hex_color TEXT,
      quantity_on_hand INTEGER NOT NULL DEFAULT 0,
      minimum_stock INTEGER NOT NULL DEFAULT 1,
      spool_size TEXT,
      cost_per_spool REAL,
      supplier TEXT,
      notes TEXT,
      pantone_code TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      order_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'quote' CHECK(status IN ('quote','approved','in_production','completed','delivered','cancelled')),
      order_date DATE NOT NULL DEFAULT CURRENT_DATE,
      due_date TEXT,
      garment_type TEXT,
      garment_color TEXT,
      garment_brand_style TEXT,
      garment_source TEXT CHECK(garment_source IN ('customer_supplied','ordered')),
      garment_supplier TEXT,
      garment_cost REAL,
      quantity INTEGER NOT NULL DEFAULT 1,
      price_per_unit REAL,
      total_price REAL,
      rush INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      machine_assignment TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS sew_outs (
      id SERIAL PRIMARY KEY,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      order_id INTEGER REFERENCES orders(id),
      thread_profile_id INTEGER REFERENCES thread_profiles(id),
      design_file_id INTEGER REFERENCES design_files(id),
      garment_description TEXT,
      result TEXT NOT NULL DEFAULT 'pass' CHECK(result IN ('pass','fail','needs_adjustment')),
      notes TEXT,
      photo_path TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS order_line_items (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      design_id INTEGER REFERENCES designs(id),
      design_version_id INTEGER REFERENCES design_versions(id),
      design_file_id INTEGER REFERENCES design_files(id),
      thread_profile_id INTEGER REFERENCES thread_profiles(id),
      placement TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL,
      notes TEXT,
      decoration_type TEXT DEFAULT 'embroidery',
      applique_type TEXT,
      applique_material TEXT
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS invoices (
      id SERIAL PRIMARY KEY,
      invoice_number TEXT NOT NULL UNIQUE,
      order_id INTEGER REFERENCES orders(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sent','paid','overdue','cancelled')),
      subtotal REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0.06,
      tax_amount REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      issue_date TEXT,
      due_date TEXT,
      paid_date TEXT,
      payment_method TEXT,
      notes TEXT,
      card_fee_rate REAL NOT NULL DEFAULT 0,
      card_fee_amount REAL NOT NULL DEFAULT 0,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS invoice_line_items (
      id SERIAL PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      description TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL DEFAULT 0
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS images (
      id SERIAL PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('design', 'sew_out')),
      entity_id INTEGER NOT NULL,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_hash TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS pricing_templates (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      base_price REAL NOT NULL DEFAULT 0,
      price_per_1k_stitches REAL NOT NULL DEFAULT 0,
      color_change_fee REAL NOT NULL DEFAULT 0,
      min_price REAL NOT NULL DEFAULT 0,
      quantity_breaks TEXT NOT NULL DEFAULT '[]',
      placement_fees TEXT NOT NULL DEFAULT '{}',
      notes TEXT,
      applique_pricing TEXT NOT NULL DEFAULT '{}',
      stitch_threshold REAL NOT NULL DEFAULT 7000,
      overage_rate_per_1k REAL NOT NULL DEFAULT 0.45,
      hat_base_price REAL NOT NULL DEFAULT 5.50,
      puff_surcharge REAL NOT NULL DEFAULT 2.00,
      specialty_garment_surcharge REAL NOT NULL DEFAULT 0.50,
      tag_line_fee REAL NOT NULL DEFAULT 2.75,
      individual_name_fee REAL NOT NULL DEFAULT 10.00,
      rebagging_fee REAL NOT NULL DEFAULT 0.50,
      special_thread_fee REAL NOT NULL DEFAULT 3.00,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS status_changes (
      id SERIAL PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('order','invoice','design','design_approval')),
      entity_id INTEGER NOT NULL,
      old_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      user_id INTEGER,
      changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS email_templates (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      template_type TEXT NOT NULL UNIQUE,
      subject_template TEXT NOT NULL DEFAULT '',
      body_template TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'operator' CHECK(role IN ('owner','manager','operator')),
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  try { await db.execute("ALTER TABLE users ADD COLUMN password_hint TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0"); } catch { /* exists */ }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS ai_conversations (
      id SERIAL PRIMARY KEY,
      entity_type TEXT,
      entity_id INTEGER,
      title TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS ai_messages (
      id SERIAL PRIMARY KEY,
      conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id),
      role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
      content TEXT NOT NULL,
      model TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS workstation_sessions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      workstation_name TEXT NOT NULL,
      session_token TEXT NOT NULL UNIQUE,
      started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_heartbeat TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ended_at TIMESTAMP
    )
  `);

  // Seed default settings
  const defaults: [string, string][] = [
    ["business_name", ""],
    ["business_address", ""],
    ["business_phone", ""],
    ["business_email", ""],
    ["default_tax_rate", "0.06"],
    ["invoice_number_prefix", "INV-"],
    ["order_number_prefix", ""],
    ["machine_names", "Machine 1,Machine 2"],
    ["theme", "dark"],
    ["card_processing_fee_rate", "0"],
    ["payment_window_days", "15"],
    ["late_fee_amount", "15"],
    ["ai_provider", ""],
    ["ai_ollama_endpoint", "http://localhost:11434"],
    ["ai_ollama_model", ""],
    ["ai_ollama_api_key", ""],
    ["ai_anthropic_key", ""],
    ["ai_anthropic_model", "claude-sonnet-4-6"],
    ["ai_openai_key", ""],
    ["ai_openai_model", "gpt-4o"],
    ["db_backend", "sqlite"],
    ["db_pg_host", ""],
    ["db_pg_port", "5432"],
    ["db_pg_database", "aimbroidery"],
    ["db_pg_user", "aimbroidery"],
    ["db_pg_password", ""],
  ];

  for (const [key, value] of defaults) {
    await db.execute(
      "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [key, value]
    );
  }

  // Seed email templates
  const emailDefaults: [string, string, string, string][] = [
    ["proof_request", "Proof Request", "Design Proof: {{design_name}} ({{version}})", "Hi {{customer_name}},\n\nPlease find attached the design proof for \"{{design_name}}\" ({{version}}).\n\nPlease review and let us know if you'd like to:\n- Approve the design as-is\n- Request revisions (please describe what changes you'd like)\n\nWe look forward to hearing from you!\n\n{{business_signature}}"],
    ["approval_confirmed", "Approval Confirmed", "Design Approved: {{design_name}}", "Hi {{customer_name}},\n\nThank you for approving \"{{design_name}}\" ({{version}})!\n\nWe will proceed with production and will keep you updated on the progress.\n\n{{business_signature}}"],
    ["revision_request", "Revision Requested", "Revision Requested: {{design_name}}", "Hi {{customer_name}},\n\nThank you for your feedback on \"{{design_name}}\" ({{version}}).\n\nWe've received your revision request and will get to work on the changes. We'll send you an updated proof when it's ready.\n\nIf you have any questions in the meantime, please don't hesitate to reach out.\n\n{{business_signature}}"],
    ["order_status_quote", "Order Status: Quote Ready", "Order {{order_number}} — Quote Ready", "Hi {{customer_name}},\n\nWe've prepared a quote for your order {{order_number}}. Please review it at your convenience.\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}"],
    ["order_status_approved", "Order Status: Approved", "Order {{order_number}} — Order Approved", "Hi {{customer_name}},\n\nGreat news! Your order {{order_number}} has been approved and will be moving to production soon.\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}"],
    ["order_status_in_production", "Order Status: In Production", "Order {{order_number}} — In Production", "Hi {{customer_name}},\n\nYour order {{order_number}} is now in production! We'll let you know when it's complete.\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}"],
    ["order_status_completed", "Order Status: Complete", "Order {{order_number}} — Order Complete", "Hi {{customer_name}},\n\nYour order {{order_number}} is complete and ready for pickup/delivery!\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}"],
    ["order_status_delivered", "Order Status: Delivered", "Order {{order_number}} — Order Delivered", "Hi {{customer_name}},\n\nYour order {{order_number}} has been delivered. Thank you for your business!\n\nIf you have any questions, please don't hesitate to reach out.\n\n{{business_signature}}"],
  ];

  for (const [type, name, subject, body] of emailDefaults) {
    await db.execute(
      "INSERT INTO email_templates (template_type, name, subject_template, body_template) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
      [type, name, subject, body]
    );
  }

  // Phase 9: soft-delete (trash) support
  try { await db.execute("ALTER TABLE orders ADD COLUMN deleted_at TIMESTAMP"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE customers ADD COLUMN deleted_at TIMESTAMP"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE designs ADD COLUMN deleted_at TIMESTAMP"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE invoices ADD COLUMN deleted_at TIMESTAMP"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE thread_spools ADD COLUMN deleted_at TIMESTAMP"); } catch { /* exists */ }

  await db.execute(
    "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    ["trash_auto_purge_days", "30"]
  );

  // Phase 10: Enhanced inventory management
  await db.execute(`
    CREATE TABLE IF NOT EXISTS inventory_transactions (
      id SERIAL PRIMARY KEY,
      thread_spool_id INTEGER REFERENCES thread_spools(id),
      supply_id INTEGER,
      transaction_type TEXT NOT NULL CHECK(transaction_type IN (
        'production_use', 'manual_adjustment', 'received_shipment',
        'waste_breakage', 'initial_stock', 'return', 'correction'
      )),
      quantity_change INTEGER NOT NULL,
      quantity_after INTEGER NOT NULL,
      reference_type TEXT,
      reference_id INTEGER,
      stitch_count_basis INTEGER,
      meters_consumed REAL,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS supplies (
      id SERIAL PRIMARY KEY,
      category TEXT NOT NULL CHECK(category IN (
        'stabilizer', 'bobbin', 'needle', 'applique_material', 'blank_garment', 'other'
      )),
      name TEXT NOT NULL,
      brand TEXT,
      sku TEXT,
      variant TEXT,
      quantity_on_hand REAL NOT NULL DEFAULT 0,
      minimum_stock REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'each',
      cost_per_unit REAL,
      supplier TEXT,
      notes TEXT,
      deleted_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id SERIAL PRIMARY KEY,
      po_number TEXT NOT NULL,
      supplier TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ordered', 'partial', 'received', 'cancelled')),
      order_date TEXT,
      expected_date TEXT,
      received_date TEXT,
      notes TEXT,
      total_cost REAL NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id SERIAL PRIMARY KEY,
      purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
      thread_spool_id INTEGER REFERENCES thread_spools(id),
      supply_id INTEGER REFERENCES supplies(id),
      quantity_ordered INTEGER NOT NULL,
      quantity_received INTEGER NOT NULL DEFAULT 0,
      unit_cost REAL,
      notes TEXT
    )
  `);

  const inventoryDefaults: [string, string][] = [
    ["thread_consumption_rate_per_1k", "5.0"],
    ["bobbin_consumption_rate_per_1k", "2.3"],
    ["thread_waste_factor", "0.12"],
    ["auto_deduct_on_complete", "true"],
    ["default_spool_size_meters", "1000"],
  ];
  for (const [key, value] of inventoryDefaults) {
    await db.execute(
      "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [key, value]
    );
  }

  // Phase 11: Custom line items (description for non-design items)
  try { await db.execute("ALTER TABLE order_line_items ADD COLUMN description TEXT"); } catch { /* exists */ }

  // Phase 11: Job expenses for tracking costs assigned to orders
  await db.execute(`
    CREATE TABLE IF NOT EXISTS job_expenses (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      description TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'other' CHECK(category IN (
        'applique_material', 'blank_garment', 'outsource', 'shipping', 'supplies', 'other'
      )),
      quantity REAL NOT NULL DEFAULT 1,
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      supplier TEXT,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // PostgreSQL full-text search index (uses GIN + tsvector instead of FTS5)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS search_index (
      id SERIAL PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      title TEXT,
      body TEXT,
      search_vector TSVECTOR
    )
  `);

  // GIN index for fast full-text search
  try {
    await db.execute(`
      CREATE INDEX IF NOT EXISTS idx_search_vector ON search_index USING GIN(search_vector)
    `);
  } catch {
    // Index already exists
  }

  // Phase 15: Built-in SMTP email — outbound email log
  await db.execute(`
    CREATE TABLE IF NOT EXISTS email_log (
      id SERIAL PRIMARY KEY,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      template_type TEXT,
      entity_type TEXT,
      entity_id INTEGER,
      status TEXT NOT NULL DEFAULT 'sent' CHECK(status IN ('sent','failed')),
      error_message TEXT,
      sent_by INTEGER REFERENCES users(id),
      sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Phase 15: SMTP settings defaults
  const smtpDefaults: [string, string][] = [
    ["smtp_host", ""],
    ["smtp_port", "587"],
    ["smtp_username", ""],
    ["smtp_password", ""],
    ["smtp_tls", "starttls"],
    ["smtp_from_name", ""],
    ["smtp_from_email", ""],
  ];
  for (const [key, value] of smtpDefaults) {
    await db.execute(
      "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING",
      [key, value]
    );
  }

  // Phase 16: Cloud backup settings defaults
  const cloudDefaults: [string, string][] = [
    ["cloud_backup_endpoint", ""],
    ["cloud_backup_region", "us-east-1"],
    ["cloud_backup_bucket", ""],
    ["cloud_backup_access_key", ""],
    ["cloud_backup_secret_key", ""],
    ["cloud_backup_passphrase", ""],
    ["cloud_backup_schedule", "manual"],
    ["cloud_backup_last_time", ""],
  ];
  for (const [key, value] of cloudDefaults) {
    await db.execute(
      "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING",
      [key, value]
    );
  }

  // Phase 16: Cloud backup history log
  await db.execute(`
    CREATE TABLE IF NOT EXISTS cloud_backup_log (
      id SERIAL PRIMARY KEY,
      object_key TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success','failed')),
      error_message TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Phase 18: Automation rules engine
  await db.execute(`
    CREATE TABLE IF NOT EXISTS automation_rules (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL,
      trigger_entity TEXT,
      trigger_filter TEXT NOT NULL DEFAULT '{}',
      action_type TEXT NOT NULL,
      action_payload TEXT NOT NULL DEFAULT '{}',
      cooldown_minutes INTEGER NOT NULL DEFAULT 60,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS automation_executions (
      id SERIAL PRIMARY KEY,
      rule_id INTEGER NOT NULL REFERENCES automation_rules(id),
      entity_type TEXT,
      entity_id INTEGER,
      status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success','failed','skipped')),
      result TEXT,
      executed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Phase 18: Mailbox cache + drafts
  await db.execute(`
    CREATE TABLE IF NOT EXISTS mailbox_cache (
      id SERIAL PRIMARY KEY,
      uid INTEGER NOT NULL,
      folder TEXT NOT NULL DEFAULT 'INBOX',
      from_address TEXT,
      from_name TEXT,
      to_address TEXT,
      subject TEXT,
      date TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      has_attachments INTEGER NOT NULL DEFAULT 0,
      snippet TEXT,
      cached_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(uid, folder)
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS email_drafts (
      id SERIAL PRIMARY KEY,
      to_address TEXT,
      to_name TEXT,
      subject TEXT,
      body TEXT,
      reply_to_uid INTEGER,
      reply_to_folder TEXT,
      attachments_json TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Phase 18: IMAP settings defaults
  const imapDefaults: [string, string][] = [
    ["imap_host", ""],
    ["imap_port", "993"],
    ["imap_username", ""],
    ["imap_password", ""],
    ["imap_tls", "true"],
  ];
  for (const [key, value] of imapDefaults) {
    await db.execute(
      "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING",
      [key, value]
    );
  }

  // ---------------------------------------------------------------------------
  // Phase 19: AI Customer Finder (Prospecting / CRM Pipeline)
  // ---------------------------------------------------------------------------

  await db.execute(`
    CREATE TABLE IF NOT EXISTS prospect_searches (
      id SERIAL PRIMARY KEY,
      search_query TEXT NOT NULL,
      location TEXT,
      radius_miles INTEGER,
      search_provider TEXT,
      result_count INTEGER NOT NULL DEFAULT 0,
      raw_results TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS prospects (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'other',
      location TEXT,
      description TEXT,
      event_name TEXT,
      event_date TEXT,
      website TEXT,
      source TEXT,
      search_query TEXT,
      search_id INTEGER REFERENCES prospect_searches(id),
      status TEXT NOT NULL DEFAULT 'new',
      notes TEXT,
      customer_id INTEGER REFERENCES customers(id),
      created_by INTEGER REFERENCES users(id),
      deleted_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS prospect_contacts (
      id SERIAL PRIMARY KEY,
      prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      title TEXT,
      email TEXT,
      phone TEXT,
      source TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS prospect_outreach (
      id SERIAL PRIMARY KEY,
      prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      contact_id INTEGER REFERENCES prospect_contacts(id),
      outreach_type TEXT NOT NULL DEFAULT 'email',
      subject TEXT,
      body TEXT,
      status TEXT NOT NULL DEFAULT 'drafted',
      email_log_id INTEGER REFERENCES email_log(id),
      sent_at TIMESTAMP,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Add calendar_feed_url column to prospects (safe to run multiple times)
  try {
    await db.execute("ALTER TABLE prospects ADD COLUMN calendar_feed_url TEXT");
  } catch {
    // Column already exists — ignore
  }

  // Web search settings defaults
  const webSearchDefaults: [string, string][] = [
    ["web_search_provider", ""],
    ["web_search_api_key", ""],
    ["web_search_engine_id", ""],
  ];
  for (const [key, value] of webSearchDefaults) {
    await db.execute(
      "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING",
      [key, value]
    );
  }

  // Phase 20: Full Calendar with custom events
  await db.execute(`
    CREATE TABLE IF NOT EXISTS calendar_events (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      event_date TEXT NOT NULL,
      event_end_date TEXT,
      event_time TEXT,
      event_end_time TEXT,
      all_day INTEGER NOT NULL DEFAULT 1,
      color TEXT NOT NULL DEFAULT 'blue',
      category TEXT NOT NULL DEFAULT 'custom' CHECK(category IN ('custom','reminder','deadline','meeting','other')),
      recurrence TEXT,
      linked_entity_type TEXT,
      linked_entity_id INTEGER,
      created_by INTEGER REFERENCES users(id),
      deleted_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Phase 19: Customer Portal — token-based access for customers + owner dashboard
  await db.execute(`
    CREATE TABLE IF NOT EXISTS portal_tokens (
      id SERIAL PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('order','invoice','proof','dashboard')),
      entity_id INTEGER,
      expires_at TIMESTAMP,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  try { await db.execute("ALTER TABLE orders ADD COLUMN portal_token TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE invoices ADD COLUMN portal_token TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE design_approvals ADD COLUMN portal_token TEXT"); } catch { /* exists */ }

  try {
    await db.execute(`INSERT INTO settings (key, value) VALUES ('portal_enabled', 'false') ON CONFLICT (key) DO NOTHING`);
    await db.execute(`INSERT INTO settings (key, value) VALUES ('portal_port', '3847') ON CONFLICT (key) DO NOTHING`);
    await db.execute(`INSERT INTO settings (key, value) VALUES ('portal_shop_name', '') ON CONFLICT (key) DO NOTHING`);
    await db.execute(`INSERT INTO settings (key, value) VALUES ('portal_owner_token', '') ON CONFLICT (key) DO NOTHING`);
    // SHA-256 hex of portal_owner_token. See portalRepository.getOrCreateDashboardToken.
    await db.execute(`INSERT INTO settings (key, value) VALUES ('portal_owner_token_hash', '') ON CONFLICT (key) DO NOTHING`);
  } catch { /* exists */ }

  // ---------------------------------------------------------------------------
  // Task Planner
  // ---------------------------------------------------------------------------
  await db.execute(`
    CREATE TABLE IF NOT EXISTS tasks (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending','in_progress','done','cancelled','blocked')),
      priority TEXT NOT NULL DEFAULT 'normal'
        CHECK(priority IN ('low','normal','high','urgent')),
      assigned_to TEXT NOT NULL DEFAULT 'user'
        CHECK(assigned_to IN ('user','ai')),
      assigned_user_id INTEGER REFERENCES users(id),
      due_date TEXT,
      due_time TEXT,
      scheduled_date TEXT,
      recurrence TEXT CHECK(recurrence IN ('daily','weekly','monthly') OR recurrence IS NULL),
      recurrence_end_date TEXT,
      blocked_by TEXT DEFAULT '[]',
      linked_entity_type TEXT,
      linked_entity_id INTEGER,
      ai_skill TEXT,
      ai_params TEXT DEFAULT '{}',
      ai_result TEXT,
      ai_executed_at TIMESTAMP,
      category TEXT NOT NULL DEFAULT 'general'
        CHECK(category IN ('general','production','follow_up','restock','billing','prospecting','admin')),
      completed_at TIMESTAMP,
      completed_by TEXT,
      notes TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS task_activity (
      id SERIAL PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id),
      action TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      performed_by TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  try {
    await db.execute(`INSERT INTO settings (key, value) VALUES ('task_ai_runner_enabled', 'true') ON CONFLICT (key) DO NOTHING`);
    await db.execute(`INSERT INTO settings (key, value) VALUES ('task_ai_runner_interval', '5') ON CONFLICT (key) DO NOTHING`);
  } catch { /* exists */ }

  // Session manager: lightweight SQL index for fast lookups (JSONL files are source of truth)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS ai_session_index (
      id SERIAL PRIMARY KEY,
      session_id TEXT NOT NULL UNIQUE,
      session_file TEXT NOT NULL,
      entity_type TEXT,
      entity_id INTEGER,
      title TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      message_count INTEGER DEFAULT 0,
      last_model TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  try {
    await db.execute(`INSERT INTO settings (key, value) VALUES ('ai_use_session_manager', 'true') ON CONFLICT (key) DO NOTHING`);
  } catch { /* exists */ }

  try {
    await db.execute(`INSERT INTO settings (key, value) VALUES ('ai_compaction_enabled', 'true') ON CONFLICT (key) DO NOTHING`);
    await db.execute(`INSERT INTO settings (key, value) VALUES ('ai_compaction_reserve_tokens', '16384') ON CONFLICT (key) DO NOTHING`);
    await db.execute(`INSERT INTO settings (key, value) VALUES ('ai_compaction_keep_recent', '20000') ON CONFLICT (key) DO NOTHING`);
  } catch { /* exists */ }

  try {
    await db.execute("ALTER TABLE ai_conversations ADD COLUMN migrated_at TEXT");
  } catch { /* Column already exists */ }

  // ---------------------------------------------------------------------------
  // QuickBooks Integration (Phase 20)
  // ---------------------------------------------------------------------------
  try { await db.execute("ALTER TABLE customers ADD COLUMN qb_sync_status TEXT DEFAULT 'unsynced'"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE customers ADD COLUMN qb_id TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE customers ADD COLUMN qb_synced_at TEXT"); } catch { /* exists */ }

  try { await db.execute("ALTER TABLE invoices ADD COLUMN qb_sync_status TEXT DEFAULT 'unsynced'"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE invoices ADD COLUMN qb_id TEXT"); } catch { /* exists */ }
  try { await db.execute("ALTER TABLE invoices ADD COLUMN qb_synced_at TEXT"); } catch { /* exists */ }

  try {
    await db.execute(`INSERT INTO settings (key, value) VALUES ('qb_auto_sync_enabled', 'false') ON CONFLICT (key) DO NOTHING`);
    await db.execute(`INSERT INTO settings (key, value) VALUES ('qb_auto_sync_interval_hours', '2') ON CONFLICT (key) DO NOTHING`);
  } catch { /* exists */ }
}
