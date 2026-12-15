/**
 * Synthetic shop data for the SQLite upgrade regression fixtures.
 *
 * Every value here is invented. Nothing comes from a real shop, customer or
 * account; the "credentials" are labelled strings, and the vault key is a
 * fixed, self-describing test constant that is never used outside tests.
 *
 * `populateSyntheticShop` is executed against the *old* release's own modules
 * (extracted from its git tag), so rows reach SQLite through that release's
 * database layer, settings repository, credential vault and integration
 * registry, exactly as the shipped app would have written them.
 */

import { SYNTHETIC_VAULT_KEY_TEXT } from "./syntheticVaultKey.mjs";

/** 32-byte AES-256 key used only by these fixtures (ASCII, obviously not random). */
export const SYNTHETIC_VAULT_KEY = new TextEncoder().encode(SYNTHETIC_VAULT_KEY_TEXT);

/** Fixed clock used to replace timestamps that old migrations stamped with datetime('now'). */
export const FIXTURE_CLOCK = "2026-11-30 12:00:00";

/** Credentials stored through the old credential vault (encrypted at rest). */
export const SYNTHETIC_VAULT_CREDENTIALS: Record<string, string> = {
  smtp_password: "synthetic-smtp-password",
  imap_password: "synthetic-imap-password",
  cloud_backup_access_key: "SYNTHETICACCESSKEY01",
  cloud_backup_secret_key: "synthetic/cloud/secret/key",
  cloud_backup_passphrase: "synthetic backup passphrase",
  ai_anthropic_key: "sk-ant-synthetic-test-key",
  ai_openai_key: "sk-synthetic-openai-test-key",
};

/** Saved through the integration registry; v1.1.2 wrote it as plaintext, v1.1.3 encrypts it. */
export const SYNTHETIC_WEB_SEARCH_KEY = "synthetic-serper-key";

/** Saved through settingsRepo, as Settings.tsx did up to v1.1.3 (plaintext). */
export const SYNTHETIC_PG_PASSWORD = "synthetic-postgres-password";

/** Every credential the upgraded app must still be able to read, by settings key. */
export const ALL_SYNTHETIC_CREDENTIALS: Record<string, string> = {
  ...SYNTHETIC_VAULT_CREDENTIALS,
  web_search_api_key: SYNTHETIC_WEB_SEARCH_KEY,
  db_pg_password: SYNTHETIC_PG_PASSWORD,
};

/** Plain (non-secret) settings a shop would have changed from the defaults. */
export const SYNTHETIC_SETTINGS: Record<string, string> = {
  business_name: "Bluebird Stitch Co. (synthetic)",
  business_email: "shop@example.invalid",
  business_phone: "555-0100",
  default_tax_rate: "0.0725",
  smtp_host: "smtp.example.invalid",
  smtp_username: "shop@example.invalid",
  db_pg_host: "pg.example.invalid",
  onboarding_completed: "true",
};

/** bcryptjs hash of "synthetic-owner-password" (cost 10, fixed salt "SyntheticFixtureSalt.."). */
export const SYNTHETIC_OWNER_PASSWORD = "synthetic-owner-password";
export const SYNTHETIC_OWNER_HASH = "$2b$10$SyntheticFixtureSalt..M7auH8u93F.4EKyiQTQlwWucke25tBy";

export interface OldAppModules {
  execute(sql: string, params?: unknown[]): Promise<unknown>;
  settingsRepo: { set(key: string, value: string): Promise<void> };
  credentialVault: { set(key: string, value: string): Promise<void> };
  registerIntegration(def: unknown): void;
  saveIntegrationConfig(id: string, config: Record<string, string>): Promise<void>;
  webSearchIntegration: unknown;
}

type Row = Record<string, string | number | null>;

/** Business rows, inserted in foreign-key order. Explicit ids keep the dump deterministic. */
export const SYNTHETIC_ROWS: [table: string, row: Row][] = [
  ["users", { id: 1, username: "owner", display_name: "Synthetic Owner", password_hash: SYNTHETIC_OWNER_HASH, role: "owner", is_active: 1, last_login: "2026-11-28 08:30:00", created_at: "2026-11-01 08:00:00", updated_at: "2026-11-01 08:00:00", password_hint: "synthetic hint", must_change_password: 0 }],
  ["users", { id: 2, username: "operator1", display_name: "Synthetic Operator", password_hash: SYNTHETIC_OWNER_HASH, role: "operator", is_active: 1, last_login: null, created_at: "2026-11-02 08:00:00", updated_at: "2026-11-02 08:00:00", password_hint: null, must_change_password: 1 }],

  ["customers", { id: 1, name: "Riverside Little League (synthetic)", company: "Riverside LL", email: "coach@example.invalid", phone: "555-0111", address: "1 Field Rd, Nowhere", notes: "Prefers navy thread", created_at: "2026-11-03 09:00:00", updated_at: "2026-11-03 09:00:00", deleted_at: null }],
  ["customers", { id: 2, name: "O'Malley's Café — \"Est. 1999\"", company: null, email: "owner@example.invalid", phone: null, address: null, notes: "Unicode ✓ and quotes ' \" survive", created_at: "2026-11-04 10:00:00", updated_at: "2026-11-05 11:00:00", deleted_at: null }],
  ["customers", { id: 3, name: "Trashed Customer (synthetic)", company: null, email: null, phone: null, address: null, notes: null, created_at: "2026-11-05 10:00:00", updated_at: "2026-11-06 10:00:00", deleted_at: "2026-11-06 10:00:00" }],

  ["designs", { id: 1, name: "Riverside Eagle Logo", customer_id: 1, description: "Left chest logo", placement: "left_chest", width_inches: 3.5, height_inches: 3.25, stitch_count: 8450, status: "approved", notes: null, created_at: "2026-11-03 09:30:00", updated_at: "2026-11-03 09:30:00", decoration_type: "embroidery", applique_type: null, applique_material: null, applique_colors: null, created_by: 1, deleted_at: null }],
  ["designs", { id: 2, name: "Café Applique Cup", customer_id: 2, description: "Tackle twill cup", placement: "full_back", width_inches: 10, height_inches: 12, stitch_count: 15200, status: "in_revision", notes: "Second proof pending", created_at: "2026-11-04 10:30:00", updated_at: "2026-11-04 10:30:00", decoration_type: "applique", applique_type: "tackle_twill", applique_material: "twill", applique_colors: "[\"#8B4513\",\"#FFFFFF\"]", created_by: 1, deleted_at: null }],
  ["design_versions", { id: 1, design_id: 1, version_number: 1, label: "v1", is_production_ready: 1, change_notes: "Initial digitize", created_at: "2026-11-03 09:35:00" }],
  ["design_versions", { id: 2, design_id: 2, version_number: 1, label: "proof-1", is_production_ready: 0, change_notes: null, created_at: "2026-11-04 10:35:00" }],
  ["design_files", { id: 1, design_version_id: 1, file_name: "eagle.dst", file_path: "designs/1/eagle.dst", file_format: "dst", file_hash: "0000synthetichash0001", variant_label: null, notes: null, is_active: 1, created_at: "2026-11-03 09:40:00" }],
  ["design_files", { id: 2, design_version_id: 2, file_name: "cup.pes", file_path: "designs/2/cup.pes", file_format: "pes", file_hash: null, variant_label: "dark garment", notes: "use 75/11 needle", is_active: 1, created_at: "2026-11-04 10:40:00" }],
  ["thread_profiles", { id: 1, design_version_id: 1, variant_label: null, name: "Navy/Gold" }],
  ["thread_colors", { id: 1, thread_profile_id: 1, needle_position: 1, color_name: "Navy", color_code: "1966", thread_brand: "Madeira", hex_color: "#1F2A44", notes: null, pantone_code: "19-4024 TCX" }],
  ["thread_colors", { id: 2, thread_profile_id: 1, needle_position: 2, color_name: "Gold", color_code: "1924", thread_brand: "Madeira", hex_color: "#C9A227", notes: "metallic", pantone_code: null }],
  ["design_approvals", { id: 1, design_version_id: 1, customer_id: 1, status: "approved", sent_date: "2026-11-03", response_date: "2026-11-04", customer_feedback: "Looks great", proof_file_path: "proofs/eagle.pdf", created_at: "2026-11-03 09:45:00", portal_token: null }],

  ["thread_spools", { id: 1, thread_brand: "Madeira", color_code: "1966", color_name: "Navy", hex_color: "#1F2A44", quantity_on_hand: 6, minimum_stock: 2, spool_size: "5500yd", cost_per_spool: 8.95, supplier: "Synthetic Thread Supply", notes: null, created_at: "2026-11-01 09:00:00", updated_at: "2026-11-20 09:00:00", pantone_code: "19-4024 TCX", deleted_at: null }],
  ["thread_spools", { id: 2, thread_brand: "Madeira", color_code: "1924", color_name: "Gold", hex_color: "#C9A227", quantity_on_hand: 0, minimum_stock: 1, spool_size: "1100yd", cost_per_spool: 4.5, supplier: null, notes: "reorder", created_at: "2026-11-01 09:05:00", updated_at: "2026-11-01 09:05:00", pantone_code: null, deleted_at: null }],
  ["supplies", { id: 1, category: "stabilizer", name: "Cutaway 2.5oz", brand: "Synthetic Backing", sku: "CA-25", variant: "12in roll", quantity_on_hand: 3.5, minimum_stock: 1, unit: "roll", cost_per_unit: 42, supplier: "Synthetic Supply", notes: null, deleted_at: null, created_at: "2026-11-01 09:10:00", updated_at: "2026-11-01 09:10:00" }],
  ["supplies", { id: 2, category: "blank_garment", name: "Polo shirt", brand: "Synthetic Apparel", sku: "PL-NVY-L", variant: "Navy L", quantity_on_hand: 24, minimum_stock: 12, unit: "each", cost_per_unit: 11.25, supplier: null, notes: null, deleted_at: null, created_at: "2026-11-01 09:15:00", updated_at: "2026-11-01 09:15:00" }],

  // A quote (orders.status = 'quote'), an in-production order and a delivered order.
  ["orders", { id: 1, order_number: "Q-2026-0001", customer_id: 2, status: "quote", order_date: "2026-11-04", due_date: "2026-12-10", garment_type: "apron", garment_color: "black", garment_brand_style: "Synthetic AP100", garment_source: "ordered", garment_supplier: "Synthetic Apparel", garment_cost: 9.5, quantity: 12, price_per_unit: 18.75, total_price: 225, rush: 0, notes: "Quote only", created_at: "2026-11-04 11:00:00", updated_at: "2026-11-04 11:00:00", machine_assignment: null, created_by: 1, deleted_at: null, portal_token: null }],
  ["orders", { id: 2, order_number: "ORD-2026-0002", customer_id: 1, status: "in_production", order_date: "2026-11-05", due_date: "2026-11-25", garment_type: "polo", garment_color: "navy", garment_brand_style: "Synthetic PL", garment_source: "customer_supplied", garment_supplier: null, garment_cost: null, quantity: 24, price_per_unit: 12.5, total_price: 300, rush: 1, notes: null, created_at: "2026-11-05 09:00:00", updated_at: "2026-11-20 09:00:00", machine_assignment: "Machine A", created_by: 2, deleted_at: null, portal_token: "synthetic-portal-token-order-2" }],
  ["orders", { id: 3, order_number: "ORD-2026-0003", customer_id: 1, status: "delivered", order_date: "2026-11-06", due_date: "2026-11-15", garment_type: "cap", garment_color: "white", garment_brand_style: null, garment_source: null, garment_supplier: null, garment_cost: null, quantity: 6, price_per_unit: 15, total_price: 90, rush: 0, notes: null, created_at: "2026-11-06 09:00:00", updated_at: "2026-11-16 09:00:00", machine_assignment: null, created_by: 1, deleted_at: null, portal_token: null }],
  ["order_line_items", { id: 1, order_id: 1, design_id: 2, design_version_id: 2, design_file_id: 2, thread_profile_id: null, placement: "full_back", quantity: 12, unit_price: 18.75, notes: null, decoration_type: "applique", applique_type: "tackle_twill", applique_material: "twill", description: "Applique cup" }],
  ["order_line_items", { id: 2, order_id: 2, design_id: 1, design_version_id: 1, design_file_id: 1, thread_profile_id: 1, placement: "left_chest", quantity: 24, unit_price: 12.5, notes: "rush", decoration_type: "embroidery", applique_type: null, applique_material: null, description: "Eagle left chest" }],
  ["sew_outs", { id: 1, design_version_id: 1, order_id: 2, thread_profile_id: 1, design_file_id: 1, garment_description: "navy polo test", result: "pass", notes: null, photo_path: "sewouts/1.jpg", created_at: "2026-11-06 12:00:00" }],
  ["images", { id: 1, entity_type: "design", entity_id: 1, file_name: "eagle.png", file_path: "images/designs/1/eagle.png", file_hash: null, is_primary: 1, sort_order: 0, created_at: "2026-11-03 09:50:00" }],
  ["images", { id: 2, entity_type: "sew_out", entity_id: 1, file_name: "photo", file_path: "sewouts/1.jpg", file_hash: null, is_primary: 1, sort_order: 0, created_at: "2026-11-06 12:00:00" }],

  ["invoices", { id: 1, invoice_number: "INV-2026-0001", order_id: 3, customer_id: 1, status: "paid", subtotal: 90, tax_rate: 0.0725, tax_amount: 6.53, discount: 0, total: 99.23, issue_date: "2026-11-16", due_date: "2026-12-16", paid_date: "2026-11-18", payment_method: "card", notes: null, created_at: "2026-11-16 10:00:00", updated_at: "2026-11-18 10:00:00", card_fee_rate: 0.03, card_fee_amount: 2.7, created_by: 1, deleted_at: null, portal_token: null }],
  ["invoices", { id: 2, invoice_number: "INV-2026-0002", order_id: 2, customer_id: 1, status: "sent", subtotal: 300, tax_rate: 0.0725, tax_amount: 21.75, discount: 10, total: 311.75, issue_date: "2026-11-21", due_date: "2026-12-21", paid_date: null, payment_method: null, notes: "Net 30", created_at: "2026-11-21 10:00:00", updated_at: "2026-11-21 10:00:00", card_fee_rate: 0, card_fee_amount: 0, created_by: 2, deleted_at: null, portal_token: null }],
  ["invoice_line_items", { id: 1, invoice_id: 1, description: "Caps, front logo", quantity: 6, unit_price: 15, amount: 90 }],
  ["invoice_line_items", { id: 2, invoice_id: 2, description: "Polos, left chest", quantity: 24, unit_price: 12.5, amount: 300 }],

  ["pricing_templates", { id: 1, name: "Standard (synthetic)", is_default: 1, base_price: 6, price_per_1k_stitches: 0.9, color_change_fee: 0.25, min_price: 8, quantity_breaks: "[{\"min\":12,\"discount\":0.1}]", placement_fees: "{\"full_back\":4}", notes: null, created_at: "2026-11-01 08:10:00", updated_at: "2026-11-01 08:10:00", applique_pricing: "{}", stitch_threshold: 7000, overage_rate_per_1k: 0.45, hat_base_price: 5.5, puff_surcharge: 2, specialty_garment_surcharge: 0.5, tag_line_fee: 2.75, individual_name_fee: 10, rebagging_fee: 0.5, special_thread_fee: 3 }],
  ["status_changes", { id: 1, entity_type: "order", entity_id: 2, old_status: "approved", new_status: "in_production", user_id: 2, changed_at: "2026-11-20 09:00:00" }],
  ["status_changes", { id: 2, entity_type: "invoice", entity_id: 1, old_status: "sent", new_status: "paid", user_id: 1, changed_at: "2026-11-18 10:00:00" }],

  ["inventory_transactions", { id: 1, thread_spool_id: 1, supply_id: null, transaction_type: "initial_stock", quantity_change: 8, quantity_after: 8, reference_type: null, reference_id: null, stitch_count_basis: null, meters_consumed: null, notes: null, created_by: 1, created_at: "2026-11-01 09:00:00" }],
  ["inventory_transactions", { id: 2, thread_spool_id: 1, supply_id: null, transaction_type: "production_use", quantity_change: -2, quantity_after: 6, reference_type: "order", reference_id: 2, stitch_count_basis: 202800, meters_consumed: 1013.4, notes: null, created_by: 2, created_at: "2026-11-20 09:30:00" }],
  ["purchase_orders", { id: 1, po_number: "PO-2026-0001", supplier: "Synthetic Thread Supply", status: "partial", order_date: "2026-11-10", expected_date: "2026-11-17", received_date: null, notes: null, total_cost: 62.65, created_by: 1, created_at: "2026-11-10 09:00:00", updated_at: "2026-11-17 09:00:00" }],
  ["purchase_order_items", { id: 1, purchase_order_id: 1, thread_spool_id: 2, supply_id: null, quantity_ordered: 5, quantity_received: 2, unit_cost: 4.5, notes: null }],
  ["purchase_order_items", { id: 2, purchase_order_id: 1, thread_spool_id: null, supply_id: 1, quantity_ordered: 1, quantity_received: 1, unit_cost: 40.15, notes: "backorder rest" }],
  ["job_expenses", { id: 1, order_id: 2, description: "Rush shipping", category: "shipping", quantity: 1, unit_cost: 14.99, total_cost: 14.99, supplier: "Synthetic Courier", notes: null, created_by: 1, created_at: "2026-11-20 10:00:00" }],

  ["email_log", { id: 1, recipient_email: "coach@example.invalid", recipient_name: "Coach", subject: "Invoice INV-2026-0001", body: "Synthetic body", template_type: "invoice_sent", entity_type: "invoice", entity_id: 1, status: "sent", error_message: null, sent_by: 1, sent_at: "2026-11-16 10:05:00" }],
  ["cloud_backup_log", { id: 1, object_key: "backups/synthetic-2026-11-20.zip", size_bytes: 123456, status: "success", error_message: null, created_at: "2026-11-20 23:00:00" }],
  ["automation_rules", { id: 1, name: "Notify on delivery", enabled: 1, trigger_type: "status_change", trigger_entity: "order", trigger_filter: "{\"new_status\":\"delivered\"}", action_type: "send_email", action_payload: "{\"template\":\"order_delivered\"}", cooldown_minutes: 60, created_at: "2026-11-01 08:20:00", updated_at: "2026-11-01 08:20:00" }],
  ["automation_executions", { id: 1, rule_id: 1, entity_type: "order", entity_id: 3, status: "success", result: "email queued", executed_at: "2026-11-16 09:01:00" }],
  ["mailbox_cache", { id: 1, uid: 4201, folder: "INBOX", from_address: "coach@example.invalid", from_name: "Coach", to_address: "shop@example.invalid", subject: "Re: proofs", date: "2026-11-04T15:00:00Z", is_read: 1, has_attachments: 0, snippet: "Looks great", cached_at: "2026-11-04 15:05:00" }],
  ["email_drafts", { id: 1, to_address: "owner@example.invalid", to_name: "Café owner", subject: "Quote Q-2026-0001", body: "Draft body", reply_to_uid: null, reply_to_folder: null, attachments_json: "[]", created_at: "2026-11-04 11:30:00", updated_at: "2026-11-04 11:30:00" }],

  ["prospect_searches", { id: 1, search_query: "youth sports leagues", location: "Nowhere", radius_miles: 25, search_provider: "serper", result_count: 1, raw_results: "[]", created_by: 1, created_at: "2026-11-12 09:00:00" }],
  ["prospects", { id: 1, name: "Synthetic Soccer Club", type: "sports_team", location: "Nowhere", description: null, event_name: null, event_date: null, website: "https://example.invalid", source: "web_search", search_query: "youth sports leagues", search_id: 1, status: "contacted", notes: null, customer_id: null, created_by: 1, deleted_at: null, created_at: "2026-11-12 09:05:00", updated_at: "2026-11-12 09:05:00", calendar_feed_url: null }],
  ["prospect_contacts", { id: 1, prospect_id: 1, name: "Synthetic Contact", title: "Treasurer", email: "treasurer@example.invalid", phone: null, source: "website", is_primary: 1, notes: null, created_at: "2026-11-12 09:10:00", updated_at: "2026-11-12 09:10:00" }],
  ["prospect_outreach", { id: 1, prospect_id: 1, contact_id: 1, outreach_type: "email", subject: "Team gear", body: "Synthetic pitch", status: "sent", email_log_id: 1, sent_at: "2026-11-12 09:20:00", notes: null, created_by: 1, created_at: "2026-11-12 09:15:00" }],
  ["calendar_events", { id: 1, title: "Pick up blanks", description: null, event_date: "2026-11-22", event_end_date: null, event_time: "09:00", event_end_time: null, all_day: 0, color: "green", category: "reminder", recurrence: null, linked_entity_type: "order", linked_entity_id: 2, created_by: 1, deleted_at: null, created_at: "2026-11-15 09:00:00", updated_at: "2026-11-15 09:00:00" }],
  ["portal_tokens", { id: 1, token: "synthetic-portal-token-order-2", entity_type: "order", entity_id: 2, expires_at: "2026-12-31 00:00:00", revoked: 0, created_at: "2026-11-20 09:00:00" }],
  ["tasks", { id: 1, title: "Reorder gold thread", description: "Spool 1924 is out", status: "pending", priority: "high", assigned_to: "user", assigned_user_id: 1, due_date: "2026-11-24", due_time: null, scheduled_date: null, recurrence: null, recurrence_end_date: null, blocked_by: "[]", linked_entity_type: "thread_spool", linked_entity_id: 2, ai_skill: null, ai_params: "{}", ai_result: null, ai_executed_at: null, category: "restock", completed_at: null, completed_by: null, notes: null, created_at: "2026-11-21 08:00:00", updated_at: "2026-11-21 08:00:00" }],
  ["task_activity", { id: 1, task_id: 1, action: "created", old_value: null, new_value: "pending", performed_by: "owner", created_at: "2026-11-21 08:00:00" }],
  ["ai_conversations", { id: 1, entity_type: "order", entity_id: 2, title: "Rush order plan", user_id: 1, created_at: "2026-11-20 08:00:00", updated_at: "2026-11-20 08:05:00", migrated_at: null }],
  ["ai_messages", { id: 1, conversation_id: 1, role: "user", content: "Can we finish order 2 by Friday?", model: null, created_at: "2026-11-20 08:00:00" }],
  ["ai_messages", { id: 2, conversation_id: 1, role: "assistant", content: "Yes, if Machine A runs it first.", model: "synthetic-model", created_at: "2026-11-20 08:00:05" }],
  ["ai_session_index", { id: 1, session_id: "synthetic-session-1", session_file: "sessions/synthetic-session-1.jsonl", entity_type: null, entity_id: null, title: "Synthetic session", user_id: 1, message_count: 4, last_model: "synthetic-model", created_at: "2026-11-21 08:00:00", updated_at: "2026-11-21 08:10:00" }],
  ["workstation_sessions", { id: 1, user_id: 1, workstation_name: "FRONT-DESK", session_token: "synthetic-session-token", started_at: "2026-11-28 08:30:00", last_heartbeat: "2026-11-28 17:00:00", ended_at: "2026-11-28 17:05:00" }],
];

/** A row in the contentless FTS5 table (rowid 101), searchable by the term below. */
export const SYNTHETIC_SEARCH_ROWID = 101;
export const SYNTHETIC_SEARCH_TERM = "bluebirdsynthetic";

export async function populateSyntheticShop(app: OldAppModules): Promise<void> {
  for (const [table, row] of SYNTHETIC_ROWS) {
    const cols = Object.keys(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");
    await app.execute(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, Object.values(row));
  }

  await app.execute(
    "INSERT INTO search_index (rowid, entity_type, entity_id, title, body) VALUES ($1, $2, $3, $4, $5)",
    [SYNTHETIC_SEARCH_ROWID, "customer", 1, "Riverside Little League", `${SYNTHETIC_SEARCH_TERM} eagle logo`],
  );

  for (const [key, value] of Object.entries(SYNTHETIC_SETTINGS)) {
    await app.settingsRepo.set(key, value);
  }
  for (const [key, value] of Object.entries(SYNTHETIC_VAULT_CREDENTIALS)) {
    await app.credentialVault.set(key, value);
  }

  app.registerIntegration(app.webSearchIntegration);
  await app.saveIntegrationConfig("web_search", {
    provider: "serper",
    api_key: SYNTHETIC_WEB_SEARCH_KEY,
    engine_id: "",
  });

  // Settings.tsx (<= v1.1.3) saved the PostgreSQL password with settingsRepo.set.
  await app.settingsRepo.set("db_pg_password", SYNTHETIC_PG_PASSWORD);
}
