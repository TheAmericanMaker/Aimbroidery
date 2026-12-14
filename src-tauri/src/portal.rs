//! Customer Portal — Embedded HTTP server for customer-facing pages and mobile dashboard.
//!
//! Serves over LAN on a configurable port (default 3456). No login required for customers;
//! access is via unique token URLs generated per order/customer. Shop owner dashboard
//! requires a separate owner token.
//!
//! Routes:
//!   GET  /health                          — Health check
//!   GET  /api/portal/order/:token         — Order status JSON
//!   GET  /api/portal/proof/:token         — Design proof details JSON
//!   POST /api/portal/proof/:token/approve — Approve a design proof
//!   POST /api/portal/proof/:token/reject  — Reject a design proof (with reason)
//!   GET  /api/portal/invoice/:token       — Invoice view JSON
//!   GET  /api/dashboard/:token            — Owner dashboard summary JSON

use crate::portal_limits::{self, PortalLimiters};
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, StatusCode},
    middleware,
    response::{Html, Json, Response},
    routing::{get, post},
    Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::{oneshot, Mutex};
use tower_http::cors::{AllowOrigin, CorsLayer};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[derive(Clone)]
pub struct PortalState {
    /// Path to the SQLite database file
    pub db_path: String,
    /// App data dir: logo and other image paths in settings are relative to it.
    /// Not the database's directory, which differs on Linux.
    pub assets_dir: std::path::PathBuf,
    /// Branding shown on customer-facing portal pages
    pub branding: PortalBranding,
}

#[derive(Clone)]
pub struct PortalBranding {
    pub shop_name: String,
    pub logo_url: Option<String>,
    pub logo_path: Option<String>,
    pub contact_email: Option<String>,
    pub contact_phone: Option<String>,
    pub accent_color: String,
}

#[derive(Deserialize)]
pub struct ProofRejectBody {
    pub reason: String,
}

// ---------------------------------------------------------------------------
// Shared server handle (for start/stop from Tauri)
// ---------------------------------------------------------------------------

struct ServerHandle {
    shutdown_tx: Option<oneshot::Sender<()>>,
    port: u16,
    /// Unique per start, so a server task only clears the handle if it is still
    /// the currently-registered instance (guards against clearing a restarted
    /// server after an old instance exits late).
    id: u64,
}

static SERVER_HANDLE: once_cell::sync::Lazy<Mutex<Option<ServerHandle>>> =
    once_cell::sync::Lazy::new(|| Mutex::new(None));

static SERVER_ID_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

// ---------------------------------------------------------------------------
// Database helpers — direct rusqlite reads (read-only, no writes except approvals)
// ---------------------------------------------------------------------------

fn open_db(path: &str) -> Result<rusqlite::Connection, String> {
    rusqlite::Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Database error: {e}"))
}

fn html_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn js_string_escape(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len());
    for character in input.chars() {
        match character {
            '\\' => escaped.push_str("\\\\"),
            '\'' => escaped.push_str("\\'"),
            '"' => escaped.push_str("\\\""),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\u{2028}' => escaped.push_str("\\u2028"),
            '\u{2029}' => escaped.push_str("\\u2029"),
            '<' => escaped.push_str("\\x3c"),
            '>' => escaped.push_str("\\x3e"),
            '&' => escaped.push_str("\\x26"),
            value if value.is_control() => {
                escaped.push_str(&format!("\\u{:04x}", value as u32));
            }
            value => escaped.push(value),
        }
    }
    escaped
}

fn is_valid_hex_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value.chars().skip(1).all(|c| c.is_ascii_hexdigit())
}

fn get_setting(db: &rusqlite::Connection, key: &str) -> Option<String> {
    db.query_row(
        "SELECT value FROM settings WHERE key = ?1",
        rusqlite::params![key],
        |row| row.get::<_, String>(0),
    )
    .ok()
    .filter(|value| !value.trim().is_empty())
}

/// SHA-256 of `input` as lowercase hex. Used for storing owner-dashboard
/// tokens in the settings table so a leaked DB snapshot doesn't hand over
/// portal access.
fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    format!("{:x}", hasher.finalize())
}

/// Constant-time byte comparison. Prevents timing side-channels when
/// comparing tokens or hashes. Returns true iff both slices have the same
/// length and identical contents.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Check an incoming owner-dashboard token against the stored credential.
///
/// Preference order:
///   1. `portal_owner_token_hash` — SHA-256 hex of the token. Written by the
///      TS side on mint, and opportunistically by the migration path.
///   2. `portal_owner_token` — legacy plaintext. Exists for upgrades from
///      builds that predate the hashing change; the TS migration will
///      replace it with a hash the next time the owner opens the dashboard
///      settings panel.
///
/// Both paths use a constant-time comparison.
fn validate_dashboard_token(db: &rusqlite::Connection, token: &str) -> bool {
    if let Some(stored_hash) = get_setting(db, "portal_owner_token_hash") {
        let incoming = sha256_hex(token);
        return constant_time_eq(stored_hash.as_bytes(), incoming.as_bytes());
    }
    if let Some(stored_plain) = get_setting(db, "portal_owner_token") {
        return constant_time_eq(stored_plain.as_bytes(), token.as_bytes());
    }
    false
}

fn load_portal_branding(db_path: &str, fallback_shop_name: &str) -> PortalBranding {
    let db = match open_db(db_path) {
        Ok(db) => db,
        Err(_) => {
            return PortalBranding {
                shop_name: fallback_shop_name.to_string(),
                logo_url: None,
                logo_path: None,
                contact_email: None,
                contact_phone: None,
                accent_color: "#2563eb".to_string(),
            }
        }
    };

    let accent = get_setting(&db, "portal_brand_color")
        .filter(|value| is_valid_hex_color(value))
        .unwrap_or_else(|| "#2563eb".to_string());

    PortalBranding {
        shop_name: get_setting(&db, "portal_shop_name")
            .or_else(|| get_setting(&db, "business_name"))
            .unwrap_or_else(|| fallback_shop_name.to_string()),
        logo_url: get_setting(&db, "portal_logo_url"),
        logo_path: get_setting(&db, "business_logo_path"),
        contact_email: get_setting(&db, "portal_contact_email")
            .or_else(|| get_setting(&db, "business_email")),
        contact_phone: get_setting(&db, "portal_contact_phone")
            .or_else(|| get_setting(&db, "business_phone")),
        accent_color: accent,
    }
}

/// Validate a token against the `portal_tokens` table.
/// Checks that the token exists, is not revoked, and has not expired.
/// Returns the entity_type so callers can verify the token matches the expected route.
fn validate_token(db: &rusqlite::Connection, token: &str) -> Result<String, String> {
    let mut stmt = db
        .prepare("SELECT entity_type, expires_at, revoked FROM portal_tokens WHERE token = ?1")
        .map_err(|e| format!("Token query error: {e}"))?;

    let (entity_type, expires_at, revoked): (String, Option<String>, i64) = stmt
        .query_row(rusqlite::params![token], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })
        .map_err(|_| "Invalid or unknown token".to_string())?;

    if revoked != 0 {
        return Err("Token has been revoked".to_string());
    }

    if let Some(exp) = expires_at {
        // Compare ISO-8601 datetime strings — SQLite datetime('now') produces the same format
        let now: String = db
            .query_row("SELECT datetime('now')", [], |row| row.get(0))
            .map_err(|e| format!("Time query error: {e}"))?;
        if exp < now {
            return Err("Token has expired".to_string());
        }
    }

    Ok(entity_type)
}

/// Validate a token and ensure it matches the expected entity type.
fn require_valid_token(
    db: &rusqlite::Connection,
    token: &str,
    expected_type: &str,
) -> Result<(), String> {
    let entity_type = validate_token(db, token)?;
    if entity_type != expected_type {
        return Err("Token type mismatch".to_string());
    }
    Ok(())
}

fn query_order_by_token(db: &rusqlite::Connection, token: &str) -> Result<Value, String> {
    let mut stmt = db
        .prepare(
            "SELECT o.id, o.order_number, o.status, o.order_date, o.due_date,
                    o.garment_type, o.garment_color, o.notes, o.total_price, o.rush,
                    c.name as customer_name, c.company as customer_company
             FROM orders o
             LEFT JOIN customers c ON o.customer_id = c.id
             WHERE o.portal_token = ?1 AND o.deleted_at IS NULL",
        )
        .map_err(|e| format!("Query error: {e}"))?;

    let row = stmt
        .query_row(rusqlite::params![token], |row| {
            Ok(json!({
                "id": row.get::<_, i64>(0)?,
                "order_number": row.get::<_, String>(1)?,
                "status": row.get::<_, String>(2)?,
                "order_date": row.get::<_, Option<String>>(3)?,
                "due_date": row.get::<_, Option<String>>(4)?,
                "garment_type": row.get::<_, Option<String>>(5)?,
                "garment_color": row.get::<_, Option<String>>(6)?,
                "notes": row.get::<_, Option<String>>(7)?,
                "total_price": row.get::<_, Option<f64>>(8)?,
                "rush": row.get::<_, Option<bool>>(9)?,
                "customer_name": row.get::<_, Option<String>>(10)?,
                "customer_company": row.get::<_, Option<String>>(11)?,
            }))
        })
        .map_err(|_| "Order not found or link expired".to_string())?;

    Ok(row)
}

fn query_proof_by_token(db: &rusqlite::Connection, token: &str) -> Result<Value, String> {
    let mut stmt = db
        .prepare(
            "SELECT da.id, da.status as approval_status, da.notes,
                    dv.version_number, dv.notes as version_notes,
                    d.name as design_name, d.description as design_description,
                    o.order_number, o.status as order_status,
                    c.name as customer_name
             FROM design_approvals da
             JOIN design_versions dv ON da.design_version_id = dv.id
             JOIN designs d ON dv.design_id = d.id
             LEFT JOIN orders o ON da.order_id = o.id
             LEFT JOIN customers c ON da.customer_id = c.id
             WHERE da.portal_token = ?1",
        )
        .map_err(|e| format!("Query error: {e}"))?;

    let row = stmt
        .query_row(rusqlite::params![token], |row| {
            Ok(json!({
                "approval_id": row.get::<_, i64>(0)?,
                "approval_status": row.get::<_, String>(1)?,
                "notes": row.get::<_, Option<String>>(2)?,
                "version_number": row.get::<_, Option<i64>>(3)?,
                "version_notes": row.get::<_, Option<String>>(4)?,
                "design_name": row.get::<_, String>(5)?,
                "design_description": row.get::<_, Option<String>>(6)?,
                "order_number": row.get::<_, Option<String>>(7)?,
                "order_status": row.get::<_, Option<String>>(8)?,
                "customer_name": row.get::<_, Option<String>>(9)?,
            }))
        })
        .map_err(|_| "Proof not found or link expired".to_string())?;

    Ok(row)
}

fn update_proof_status(
    db: &rusqlite::Connection,
    token: &str,
    status: &str,
    response_notes: Option<&str>,
) -> Result<(), String> {
    let affected = db
        .execute(
            "UPDATE design_approvals
             SET status = ?1, response_notes = ?2, responded_at = datetime('now')
             WHERE portal_token = ?3 AND status = 'pending_review'",
            rusqlite::params![status, response_notes, token],
        )
        .map_err(|e| format!("Update error: {e}"))?;

    if affected == 0 {
        return Err("Proof not found, already responded, or link expired".to_string());
    }
    Ok(())
}

fn query_invoice_by_token(db: &rusqlite::Connection, token: &str) -> Result<Value, String> {
    let mut stmt = db
        .prepare(
            "SELECT i.id, i.invoice_number, i.status, i.issue_date, i.due_date,
                    i.subtotal, i.tax_rate, i.tax_amount, i.total, i.notes, i.paid_date,
                    c.name as customer_name, c.company as customer_company,
                    c.email as customer_email
             FROM invoices i
             LEFT JOIN customers c ON i.customer_id = c.id
             WHERE i.portal_token = ?1",
        )
        .map_err(|e| format!("Query error: {e}"))?;

    let row = stmt
        .query_row(rusqlite::params![token], |row| {
            Ok(json!({
                "id": row.get::<_, i64>(0)?,
                "invoice_number": row.get::<_, String>(1)?,
                "status": row.get::<_, String>(2)?,
                "issue_date": row.get::<_, Option<String>>(3)?,
                "due_date": row.get::<_, Option<String>>(4)?,
                "subtotal": row.get::<_, Option<f64>>(5)?,
                "tax_rate": row.get::<_, Option<f64>>(6)?,
                "tax_amount": row.get::<_, Option<f64>>(7)?,
                "total": row.get::<_, Option<f64>>(8)?,
                "notes": row.get::<_, Option<String>>(9)?,
                "paid_date": row.get::<_, Option<String>>(10)?,
                "customer_name": row.get::<_, Option<String>>(11)?,
                "customer_company": row.get::<_, Option<String>>(12)?,
                "customer_email": row.get::<_, Option<String>>(13)?,
            }))
        })
        .map_err(|_| "Invoice not found or link expired".to_string())?;

    Ok(row)
}

fn query_dashboard(db: &rusqlite::Connection, token: &str) -> Result<Value, String> {
    // Verify owner token. See `validate_dashboard_token` for the storage
    // format and legacy-compatibility behaviour.
    if !validate_dashboard_token(db, token) {
        return Err("Invalid dashboard token".to_string());
    }

    // Get summary stats
    let active_orders: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM orders WHERE status IN ('approved', 'in_production') AND deleted_at IS NULL",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);

    let overdue_orders: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM orders WHERE due_date < date('now') AND status NOT IN ('completed', 'delivered', 'cancelled') AND deleted_at IS NULL",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);

    let pending_approvals: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM design_approvals WHERE status = 'pending_review'",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);

    let unpaid_invoices: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM invoices WHERE status IN ('draft', 'sent') AND deleted_at IS NULL",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);

    let total_revenue_month: f64 = db
        .query_row(
            "SELECT COALESCE(SUM(total), 0) FROM invoices WHERE status = 'paid' AND paid_date >= date('now', 'start of month') AND deleted_at IS NULL",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0.0);

    // Recent orders (last 10)
    let mut recent_stmt = db
        .prepare(
            "SELECT o.order_number, o.status, o.due_date, c.name as customer_name
             FROM orders o
             LEFT JOIN customers c ON o.customer_id = c.id
             WHERE o.deleted_at IS NULL
             ORDER BY o.created_at DESC LIMIT 10",
        )
        .map_err(|e| format!("Query error: {e}"))?;

    let recent_orders: Vec<Value> = recent_stmt
        .query_map([], |row| {
            Ok(json!({
                "order_number": row.get::<_, String>(0)?,
                "status": row.get::<_, String>(1)?,
                "due_date": row.get::<_, Option<String>>(2)?,
                "customer_name": row.get::<_, Option<String>>(3)?,
            }))
        })
        .map_err(|e| format!("Query error: {e}"))?
        .filter_map(|r| r.ok())
        .collect();

    Ok(json!({
        "active_orders": active_orders,
        "overdue_orders": overdue_orders,
        "pending_approvals": pending_approvals,
        "unpaid_invoices": unpaid_invoices,
        "revenue_this_month": total_revenue_month,
        "recent_orders": recent_orders,
    }))
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

async fn health_handler(State(state): State<Arc<PortalState>>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "shop_name": state.branding.shop_name,
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

async fn order_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
    })?;

    require_valid_token(&db, &token, "order")
        .map_err(|e| (StatusCode::FORBIDDEN, Json(json!({ "error": e }))))?;

    query_order_by_token(&db, &token)
        .map(Json)
        .map_err(|e| (StatusCode::NOT_FOUND, Json(json!({ "error": e }))))
}

async fn proof_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
    })?;

    require_valid_token(&db, &token, "proof")
        .map_err(|e| (StatusCode::FORBIDDEN, Json(json!({ "error": e }))))?;

    query_proof_by_token(&db, &token)
        .map(Json)
        .map_err(|e| (StatusCode::NOT_FOUND, Json(json!({ "error": e }))))
}

async fn proof_approve_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
    })?;

    require_valid_token(&db, &token, "proof")
        .map_err(|e| (StatusCode::FORBIDDEN, Json(json!({ "error": e }))))?;

    update_proof_status(&db, &token, "approved", None)
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))))?;

    Ok(Json(
        json!({ "success": true, "message": "Proof approved" }),
    ))
}

async fn proof_reject_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
    Json(body): Json<ProofRejectBody>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
    })?;

    require_valid_token(&db, &token, "proof")
        .map_err(|e| (StatusCode::FORBIDDEN, Json(json!({ "error": e }))))?;

    update_proof_status(&db, &token, "rejected", Some(&body.reason))
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))))?;

    Ok(Json(
        json!({ "success": true, "message": "Proof rejected with feedback" }),
    ))
}

async fn invoice_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
    })?;

    require_valid_token(&db, &token, "invoice")
        .map_err(|e| (StatusCode::FORBIDDEN, Json(json!({ "error": e }))))?;

    query_invoice_by_token(&db, &token)
        .map(Json)
        .map_err(|e| (StatusCode::NOT_FOUND, Json(json!({ "error": e }))))
}

async fn dashboard_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
    })?;

    require_valid_token(&db, &token, "dashboard")
        .map_err(|e| (StatusCode::FORBIDDEN, Json(json!({ "error": e }))))?;

    query_dashboard(&db, &token)
        .map(Json)
        .map_err(|e| (StatusCode::FORBIDDEN, Json(json!({ "error": e }))))
}

// ---------------------------------------------------------------------------
// HTML page handlers — self-contained pages that call the JSON API
// ---------------------------------------------------------------------------

fn base_html(branding: &PortalBranding, title: &str, body: &str) -> String {
    let shop_name = html_escape(&branding.shop_name);
    let title = html_escape(title);
    let accent_color = html_escape(&branding.accent_color);
    let contact = [
        branding.contact_phone.as_ref(),
        branding.contact_email.as_ref(),
    ]
    .into_iter()
    .flatten()
    .map(|value| html_escape(value))
    .collect::<Vec<_>>()
    .join(" | ");
    let contact_html = if contact.is_empty() {
        String::new()
    } else {
        format!(r#"<div class="contact">{contact}</div>"#)
    };
    let logo_src = branding
        .logo_url
        .as_deref()
        .filter(|url| url.starts_with("https://") || url.starts_with("http://"))
        .map(html_escape)
        .or_else(|| {
            branding
                .logo_path
                .as_ref()
                .map(|_| "/assets/portal-logo".to_string())
        });
    let logo_html = logo_src
        .map(|src| format!(r#"<img class="logo" src="{src}" alt="">"#))
        .unwrap_or_default();

    format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{title} — {shop_name}</title>
<style>
  * {{ margin: 0; padding: 0; box-sizing: border-box; }}
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
         background: #f8f9fa; color: #1a1a2e; min-height: 100vh; }}
  :root {{ --portal-brand: {accent_color}; }}
  .container {{ max-width: 640px; margin: 0 auto; padding: 24px 16px; }}
  .header {{ text-align: center; padding: 24px 0 16px; border-bottom: 2px solid var(--portal-brand); margin-bottom: 24px; }}
  .logo {{ max-width: 180px; max-height: 64px; object-fit: contain; margin-bottom: 12px; }}
  .header h1 {{ font-size: 20px; font-weight: 700; color: #1a1a2e; }}
  .header .shop {{ font-size: 13px; color: #666; margin-top: 4px; }}
  .header .contact {{ font-size: 12px; color: #777; margin-top: 4px; }}
  .card {{ background: #fff; border-radius: 12px; padding: 20px; margin-bottom: 16px;
           box-shadow: 0 1px 3px rgba(0,0,0,0.08); border: 1px solid #e8e8e8; }}
  .card h2 {{ font-size: 15px; font-weight: 600; margin-bottom: 12px; color: #333; }}
  .row {{ display: flex; justify-content: space-between; padding: 8px 0;
          border-bottom: 1px solid #f0f0f0; font-size: 14px; }}
  .row:last-child {{ border-bottom: none; }}
  .row .label {{ color: #666; }}
  .row .value {{ font-weight: 500; text-align: right; }}
  .badge {{ display: inline-block; padding: 3px 10px; border-radius: 20px;
            font-size: 12px; font-weight: 600; text-transform: uppercase; }}
  .badge-quote {{ background: #e3f2fd; color: #1565c0; }}
  .badge-approved {{ background: #e8f5e9; color: #2e7d32; }}
  .badge-in_production {{ background: #fff3e0; color: #e65100; }}
  .badge-completed {{ background: #e8f5e9; color: #2e7d32; }}
  .badge-delivered {{ background: #f3e5f5; color: #7b1fa2; }}
  .badge-cancelled {{ background: #ffebee; color: #c62828; }}
  .badge-pending {{ background: #fff3e0; color: #e65100; }}
  .badge-rejected {{ background: #ffebee; color: #c62828; }}
  .badge-paid {{ background: #e8f5e9; color: #2e7d32; }}
  .badge-sent {{ background: #e3f2fd; color: #1565c0; }}
  .badge-draft {{ background: #f5f5f5; color: #666; }}
  .badge-rush {{ background: #ffebee; color: #c62828; }}
  .btn {{ display: inline-block; padding: 10px 24px; border-radius: 8px; font-size: 14px;
          font-weight: 600; border: none; cursor: pointer; text-align: center; transition: all 0.2s; }}
  .btn-approve {{ background: #2e7d32; color: #fff; }}
  .btn-approve:hover {{ background: #1b5e20; }}
  .btn-reject {{ background: #fff; color: #c62828; border: 2px solid #c62828; }}
  .btn-reject:hover {{ background: #ffebee; }}
  .btn-group {{ display: flex; gap: 12px; margin-top: 16px; }}
  .btn-group .btn {{ flex: 1; }}
  .amount {{ font-size: 28px; font-weight: 700; color: #1a1a2e; text-align: center; padding: 16px 0; }}
  .error {{ text-align: center; padding: 40px 20px; color: #c62828; }}
  .loading {{ text-align: center; padding: 40px 20px; color: #666; }}
  textarea {{ width: 100%; padding: 10px; border: 1px solid #ddd; border-radius: 8px;
             font-family: inherit; font-size: 14px; resize: vertical; min-height: 80px; }}
  .modal {{ display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.5);
            z-index: 100; align-items: center; justify-content: center; }}
  .modal.open {{ display: flex; }}
  .modal-body {{ background: #fff; border-radius: 12px; padding: 24px; width: 90%; max-width: 400px; }}
  .modal-body h3 {{ margin-bottom: 12px; font-size: 16px; }}
  .success {{ text-align: center; padding: 32px; color: #2e7d32; }}
  .success svg {{ width: 48px; height: 48px; margin-bottom: 12px; }}
  .footer {{ text-align: center; padding: 24px 0; font-size: 11px; color: #999; }}
</style>
</head>
<body>
<div class="container">
  <div class="header">
    {logo_html}
    <h1>{title}</h1>
    <div class="shop">{shop_name}</div>
    {contact_html}
  </div>
  <div id="content">
    <div class="loading">Loading…</div>
  </div>
  <div class="footer">Powered by Aimbroidery</div>
</div>
{body}
</body>
</html>"#,
        title = title,
        shop_name = shop_name,
        accent_color = accent_color,
        logo_html = logo_html,
        contact_html = contact_html,
        body = body,
    )
}

async fn order_page_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
) -> Result<Html<String>, (StatusCode, Html<String>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Html(format!("<p>Server error: {e}</p>")),
        )
    })?;
    require_valid_token(&db, &token, "order").map_err(|e| {
        (StatusCode::FORBIDDEN, Html(base_html(&state.branding, "Access Denied",
            &format!(r#"<script>document.getElementById('content').innerHTML='<div class="error"><p>⚠ {e}</p><p style="margin-top:8px;font-size:13px;color:#999">This link may have expired or been revoked.</p></div>';</script>"#))))
    })?;
    let token = js_string_escape(&token);
    let script = format!(
        r#"<script>
function escHtml(s) {{
  if (s == null) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}}
const portalToken = '{token}';
fetch('/api/portal/order/' + encodeURIComponent(portalToken))
  .then(r => r.ok ? r.json() : Promise.reject('Order not found'))
  .then(d => {{
    const rush = d.rush ? '<span class="badge badge-rush">RUSH</span> ' : '';
    document.getElementById('content').innerHTML = `
      <div class="card">
        <h2>Order ${{escHtml(d.order_number)}}</h2>
        <div class="row"><span class="label">Status</span><span class="value">${{rush}}<span class="badge badge-${{d.status}}">${{d.status.replace('_',' ')}}</span></span></div>
        <div class="row"><span class="label">Customer</span><span class="value">${{escHtml(d.customer_name) || '—'}}</span></div>
        ${{d.customer_company ? `<div class="row"><span class="label">Company</span><span class="value">${{escHtml(d.customer_company)}}</span></div>` : ''}}
        <div class="row"><span class="label">Order Date</span><span class="value">${{d.order_date || '—'}}</span></div>
        ${{d.due_date ? `<div class="row"><span class="label">Due Date</span><span class="value">${{d.due_date}}</span></div>` : ''}}
        ${{d.garment_type ? `<div class="row"><span class="label">Garment</span><span class="value">${{escHtml(d.garment_type)}}${{d.garment_color ? ' — ' + escHtml(d.garment_color) : ''}}</span></div>` : ''}}
        ${{d.total_price != null ? `<div class="row"><span class="label">Total</span><span class="value">$${{d.total_price.toFixed(2)}}</span></div>` : ''}}
      </div>
      ${{d.notes ? `<div class="card"><h2>Notes</h2><p style="font-size:14px;color:#555">${{escHtml(d.notes)}}</p></div>` : ''}}
    `;
  }})
  .catch(e => {{
    document.getElementById('content').innerHTML = '<div class="error"><p>⚠ ' + escHtml(e) + '</p><p style="margin-top:8px;font-size:13px;color:#999">This link may have expired or is invalid.</p></div>';
  }});
</script>"#,
        token = token,
    );
    Ok(Html(base_html(&state.branding, "Order Status", &script)))
}

async fn proof_page_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
) -> Result<Html<String>, (StatusCode, Html<String>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Html(format!("<p>Server error: {e}</p>")),
        )
    })?;
    require_valid_token(&db, &token, "proof").map_err(|e| {
        (StatusCode::FORBIDDEN, Html(base_html(&state.branding, "Access Denied",
            &format!(r#"<script>document.getElementById('content').innerHTML='<div class="error"><p>⚠ {e}</p><p style="margin-top:8px;font-size:13px;color:#999">This link may have expired or been revoked.</p></div>';</script>"#))))
    })?;
    let token = js_string_escape(&token);
    let script = format!(
        r#"<div id="rejectModal" class="modal">
  <div class="modal-body">
    <h3>Feedback for Revision</h3>
    <p style="font-size:13px;color:#666;margin-bottom:12px">Please describe what changes you'd like:</p>
    <textarea id="rejectReason" placeholder="e.g. Make the logo bigger, change thread color to navy..."></textarea>
    <div class="btn-group" style="margin-top:12px">
      <button class="btn btn-reject" onclick="document.getElementById('rejectModal').classList.remove('open')">Cancel</button>
      <button class="btn btn-approve" onclick="submitReject()">Send Feedback</button>
    </div>
  </div>
</div>
<script>
function escHtml(s) {{
  if (s == null) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}}
const proofToken = '{token}';
const encodedProofToken = encodeURIComponent(proofToken);
fetch('/api/portal/proof/' + encodedProofToken)
  .then(r => r.ok ? r.json() : Promise.reject('Proof not found'))
  .then(d => {{
    const isPending = d.approval_status === 'pending_review';
    document.getElementById('content').innerHTML = `
      <div class="card">
        <h2>${{escHtml(d.design_name)}}</h2>
        <div class="row"><span class="label">Version</span><span class="value">v${{d.version_number || 1}}</span></div>
        <div class="row"><span class="label">Status</span><span class="value"><span class="badge badge-${{d.approval_status}}">${{d.approval_status}}</span></span></div>
        ${{d.order_number ? `<div class="row"><span class="label">Order</span><span class="value">${{escHtml(d.order_number)}}</span></div>` : ''}}
        ${{d.customer_name ? `<div class="row"><span class="label">Customer</span><span class="value">${{escHtml(d.customer_name)}}</span></div>` : ''}}
      </div>
      ${{d.version_notes ? `<div class="card"><h2>Design Notes</h2><p style="font-size:14px;color:#555">${{escHtml(d.version_notes)}}</p></div>` : ''}}
      ${{isPending ? `
        <div class="card">
          <h2>Your Response</h2>
          <p style="font-size:13px;color:#666;margin-bottom:12px">Please review the design above and let us know if it's ready to stitch.</p>
          <div class="btn-group">
            <button class="btn btn-reject" onclick="document.getElementById('rejectModal').classList.add('open')">Request Changes</button>
            <button class="btn btn-approve" onclick="submitApprove()">Approve Design</button>
          </div>
        </div>
      ` : `
        <div class="success">
          <p style="font-size:16px;font-weight:600">${{d.approval_status === 'approved' ? '✓ Design Approved' : '✎ Changes Requested'}}</p>
          ${{d.notes ? '<p style="margin-top:8px;font-size:13px;color:#666">' + escHtml(d.notes) + '</p>' : ''}}
        </div>
      `}}
    `;
  }})
  .catch(e => {{
    document.getElementById('content').innerHTML = '<div class="error"><p>⚠ ' + escHtml(e) + '</p></div>';
  }});

function submitApprove() {{
  if (!confirm('Approve this design for production?')) return;
  fetch('/api/portal/proof/' + encodedProofToken + '/approve', {{ method: 'POST' }})
    .then(r => r.json())
    .then(() => {{
      document.getElementById('content').innerHTML = '<div class="success"><p style="font-size:18px;font-weight:600">✓ Design Approved!</p><p style="margin-top:8px;font-size:14px;color:#666">Thank you! We\'ll begin production shortly.</p></div>';
    }})
    .catch(() => alert('Something went wrong. Please try again.'));
}}

function submitReject() {{
  const reason = document.getElementById('rejectReason').value.trim();
  if (!reason) {{ alert('Please describe the changes you\'d like.'); return; }}
  fetch('/api/portal/proof/' + encodedProofToken + '/reject', {{
    method: 'POST',
    headers: {{ 'Content-Type': 'application/json' }},
    body: JSON.stringify({{ reason }})
  }})
    .then(r => r.json())
    .then(() => {{
      document.getElementById('rejectModal').classList.remove('open');
      document.getElementById('content').innerHTML = '<div class="success"><p style="font-size:18px;font-weight:600">✎ Feedback Sent</p><p style="margin-top:8px;font-size:14px;color:#666">We\'ll revise the design and send you an updated proof.</p></div>';
    }})
    .catch(() => alert('Something went wrong. Please try again.'));
}}
</script>"#,
        token = token,
    );
    Ok(Html(base_html(
        &state.branding,
        "Design Proof Review",
        &script,
    )))
}

async fn invoice_page_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
) -> Result<Html<String>, (StatusCode, Html<String>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Html(format!("<p>Server error: {e}</p>")),
        )
    })?;
    require_valid_token(&db, &token, "invoice").map_err(|e| {
        (StatusCode::FORBIDDEN, Html(base_html(&state.branding, "Access Denied",
            &format!(r#"<script>document.getElementById('content').innerHTML='<div class="error"><p>⚠ {e}</p><p style="margin-top:8px;font-size:13px;color:#999">This link may have expired or been revoked.</p></div>';</script>"#))))
    })?;
    let token = js_string_escape(&token);
    let script = format!(
        r#"<script>
function escHtml(s) {{
  if (s == null) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}}
const portalToken = '{token}';
fetch('/api/portal/invoice/' + encodeURIComponent(portalToken))
  .then(r => r.ok ? r.json() : Promise.reject('Invoice not found'))
  .then(d => {{
    document.getElementById('content').innerHTML = `
      <div class="card">
        <h2>Invoice ${{escHtml(d.invoice_number)}}</h2>
        <div class="row"><span class="label">Status</span><span class="value"><span class="badge badge-${{d.status}}">${{d.status}}</span></span></div>
        <div class="row"><span class="label">Customer</span><span class="value">${{escHtml(d.customer_name) || '—'}}</span></div>
        ${{d.customer_company ? `<div class="row"><span class="label">Company</span><span class="value">${{escHtml(d.customer_company)}}</span></div>` : ''}}
        <div class="row"><span class="label">Issue Date</span><span class="value">${{d.issue_date || '—'}}</span></div>
        ${{d.due_date ? `<div class="row"><span class="label">Due Date</span><span class="value">${{d.due_date}}</span></div>` : ''}}
      </div>
      <div class="card">
        <div class="row"><span class="label">Subtotal</span><span class="value">$${{(d.subtotal || 0).toFixed(2)}}</span></div>
        ${{d.tax_rate ? `<div class="row"><span class="label">Tax (${{(d.tax_rate * 100).toFixed(1)}}%)</span><span class="value">$${{(d.tax_amount || 0).toFixed(2)}}</span></div>` : ''}}
        <div class="amount">$${{(d.total || 0).toFixed(2)}}</div>
        ${{d.status === 'paid' ? `<div class="success" style="padding:8px"><p style="font-size:14px;font-weight:600">✓ Paid${{d.paid_date ? ' on ' + d.paid_date : ''}}</p></div>` : ''}}
      </div>
      ${{d.notes ? `<div class="card"><h2>Notes</h2><p style="font-size:14px;color:#555">${{escHtml(d.notes)}}</p></div>` : ''}}
    `;
  }})
  .catch(e => {{
    document.getElementById('content').innerHTML = '<div class="error"><p>⚠ ' + escHtml(e) + '</p></div>';
  }});
</script>"#,
        token = token,
    );
    Ok(Html(base_html(&state.branding, "Invoice", &script)))
}

async fn dashboard_page_handler(
    Path(token): Path<String>,
    State(state): State<Arc<PortalState>>,
) -> Result<Html<String>, (StatusCode, Html<String>)> {
    let db = open_db(&state.db_path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Html(format!("<p>Server error: {e}</p>")),
        )
    })?;
    require_valid_token(&db, &token, "dashboard").map_err(|e| {
        (StatusCode::FORBIDDEN, Html(base_html(&state.branding, "Access Denied",
            &format!(r#"<script>document.getElementById('content').innerHTML='<div class="error"><p>⚠ {e}</p><p style="margin-top:8px;font-size:13px;color:#999">This link may have expired or been revoked.</p></div>';</script>"#))))
    })?;
    let token = js_string_escape(&token);
    let script = format!(
        r#"<script>
function escHtml(s) {{
  if (s == null) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}}
const portalToken = '{token}';
fetch('/api/dashboard/' + encodeURIComponent(portalToken))
  .then(r => r.ok ? r.json() : Promise.reject('Invalid token'))
  .then(d => {{
    const ordersHtml = d.recent_orders.map(o => `
      <div class="row">
        <span class="label">${{escHtml(o.order_number)}} — ${{escHtml(o.customer_name) || 'Unknown'}}</span>
        <span class="value"><span class="badge badge-${{o.status}}">${{o.status.replace('_',' ')}}</span></span>
      </div>
    `).join('');

    document.getElementById('content').innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px">
        <div class="card" style="text-align:center">
          <div style="font-size:28px;font-weight:700;color:#1565c0">${{d.active_orders}}</div>
          <div style="font-size:12px;color:#666">Active Orders</div>
        </div>
        <div class="card" style="text-align:center">
          <div style="font-size:28px;font-weight:700;color:${{d.overdue_orders > 0 ? '#c62828' : '#2e7d32'}}">${{d.overdue_orders}}</div>
          <div style="font-size:12px;color:#666">Overdue</div>
        </div>
        <div class="card" style="text-align:center">
          <div style="font-size:28px;font-weight:700;color:#e65100">${{d.pending_approvals}}</div>
          <div style="font-size:12px;color:#666">Pending Proofs</div>
        </div>
        <div class="card" style="text-align:center">
          <div style="font-size:28px;font-weight:700;color:#7b1fa2">${{d.unpaid_invoices}}</div>
          <div style="font-size:12px;color:#666">Unpaid Invoices</div>
        </div>
      </div>
      <div class="card" style="text-align:center;margin-bottom:16px">
        <div style="font-size:12px;color:#666;margin-bottom:4px">Revenue This Month</div>
        <div style="font-size:32px;font-weight:700;color:#2e7d32">$${{d.revenue_this_month.toLocaleString(undefined, {{minimumFractionDigits: 2}})}}</div>
      </div>
      <div class="card">
        <h2>Recent Orders</h2>
        ${{ordersHtml || '<p style="font-size:13px;color:#999;padding:8px 0">No orders yet</p>'}}
      </div>
    `;
  }})
  .catch(e => {{
    document.getElementById('content').innerHTML = '<div class="error"><p>⚠ ' + e + '</p><p style="margin-top:8px;font-size:13px;color:#999">Check that your dashboard token is correct.</p></div>';
  }});
</script>"#,
        token = token,
    );
    Ok(Html(base_html(&state.branding, "Shop Dashboard", &script)))
}

async fn portal_logo_handler(
    State(state): State<Arc<PortalState>>,
) -> Result<Response, StatusCode> {
    let Some(logo_path) = state.branding.logo_path.as_ref() else {
        return Err(StatusCode::NOT_FOUND);
    };

    let normalized = logo_path.replace('\\', "/");
    if normalized.starts_with('/') || normalized.contains("..") {
        return Err(StatusCode::FORBIDDEN);
    }

    let full_path = state.assets_dir.join(&normalized);
    let bytes = tokio::fs::read(&full_path)
        .await
        .map_err(|_| StatusCode::NOT_FOUND)?;

    let content_type = match full_path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("svg") => "image/svg+xml",
        Some("webp") => "image/webp",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        _ => "image/png",
    };

    Response::builder()
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::from(bytes))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

fn build_router(state: Arc<PortalState>, limiters: PortalLimiters) -> Router {
    // Read tier: token-guarded GETs. Generous enough for legitimate polling
    // (30/min/IP) but tight enough to make token enumeration impractical.
    let reads = Router::new()
        .route("/order/{token}", get(order_page_handler))
        .route("/proof/{token}", get(proof_page_handler))
        .route("/invoice/{token}", get(invoice_page_handler))
        .route("/api/portal/order/{token}", get(order_handler))
        .route("/api/portal/proof/{token}", get(proof_handler))
        .route("/api/portal/invoice/{token}", get(invoice_handler))
        .route_layer(middleware::from_fn_with_state(
            limiters.clone(),
            portal_limits::reads_middleware,
        ));

    // Mutation tier: proof approve/reject. Tight limit (5/min/IP) since a
    // single customer shouldn't need to toggle a decision dozens of times.
    let mutations = Router::new()
        .route(
            "/api/portal/proof/{token}/approve",
            post(proof_approve_handler),
        )
        .route(
            "/api/portal/proof/{token}/reject",
            post(proof_reject_handler),
        )
        .route_layer(middleware::from_fn_with_state(
            limiters.clone(),
            portal_limits::mutations_middleware,
        ));

    // Dashboard tier: owner's own dashboard. 20/min/IP — high enough for
    // the owner opening it on their phone, low enough to slow token
    // brute-force to effectively infeasible given 128-bit entropy.
    let dash = Router::new()
        .route("/dashboard/{token}", get(dashboard_page_handler))
        .route("/api/dashboard/{token}", get(dashboard_handler))
        .route_layer(middleware::from_fn_with_state(
            limiters,
            portal_limits::dashboard_middleware,
        ));

    Router::new()
        .route("/health", get(health_handler))
        .route("/assets/portal-logo", get(portal_logo_handler))
        .merge(reads)
        .merge(mutations)
        .merge(dash)
        .layer(
            CorsLayer::new()
                .allow_origin(AllowOrigin::list([
                    "https://tauri.localhost".parse().unwrap(),
                    "http://tauri.localhost".parse().unwrap(),
                ]))
                .allow_methods([axum::http::Method::GET, axum::http::Method::POST])
                .allow_headers([axum::http::header::CONTENT_TYPE]),
        )
        .with_state(state)
}

// ---------------------------------------------------------------------------
// Tauri commands — start / stop / status
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn portal_start(
    app: tauri::AppHandle,
    port: Option<u16>,
    shop_name: Option<String>,
    lan_access: Option<bool>,
) -> Result<String, String> {
    let mut handle = SERVER_HANDLE.lock().await;
    if handle.is_some() {
        return Err("Portal server is already running".to_string());
    }

    let port = port.unwrap_or(3456);
    let shop_name = shop_name.unwrap_or_else(|| "Aimbroidery Shop".to_string());

    // The database lives in the app config dir (see `crate::database_dir`),
    // which on Linux is not the AppData dir.
    let db_path = crate::database_dir(&app)?
        .join(crate::DB_FILENAME)
        .to_string_lossy()
        .to_string();

    let branding = load_portal_branding(&db_path, &shop_name);
    let assets_dir = crate::app_data_dir(&app)?;
    let state = Arc::new(PortalState {
        db_path,
        assets_dir,
        branding,
    });
    let limiters = PortalLimiters::default();
    let router = build_router(state, limiters);

    let bind_ip = if lan_access.unwrap_or(false) {
        [0, 0, 0, 0] // All interfaces — accessible on LAN
    } else {
        [127, 0, 0, 1] // Localhost only — default, more secure
    };
    let addr = SocketAddr::from((bind_ip, port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|e| format!("Failed to bind port {port}: {e}"))?;

    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let server_id = SERVER_ID_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);

    // Register the handle before spawning so the task can tell whether it is
    // still the current server when it exits.
    *handle = Some(ServerHandle {
        shutdown_tx: Some(shutdown_tx),
        port,
        id: server_id,
    });

    tokio::spawn(async move {
        // `into_make_service_with_connect_info::<SocketAddr>()` is required so
        // the rate-limit middleware can extract the client IP via
        // `ConnectInfo<SocketAddr>`.
        let result = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async {
            let _ = shutdown_rx.await;
        })
        .await;

        if let Err(e) = &result {
            eprintln!("[portal] server on port {port} exited with error: {e}");
        }

        // If this instance is still the registered server, it exited on its own
        // (a deliberate portal_stop already took the handle). Clear it so
        // portal_status stops reporting a dead server as running.
        let mut handle = SERVER_HANDLE.lock().await;
        if handle.as_ref().map(|h| h.id) == Some(server_id) {
            *handle = None;
            eprintln!("[portal] cleared handle for exited server on port {port}");
        }
    });

    // Determine URL for display
    let url = if lan_access.unwrap_or(false) {
        let local_ip = local_ip_address::local_ip()
            .map(|ip| ip.to_string())
            .unwrap_or_else(|_| "localhost".to_string());
        format!("http://{}:{}", local_ip, port)
    } else {
        format!("http://localhost:{}", port)
    };

    Ok(url)
}

#[tauri::command]
pub async fn portal_stop() -> Result<String, String> {
    let mut handle = SERVER_HANDLE.lock().await;
    if let Some(mut h) = handle.take() {
        if let Some(tx) = h.shutdown_tx.take() {
            let _ = tx.send(());
        }
        Ok(format!("Portal server stopped (was on port {})", h.port))
    } else {
        Err("Portal server is not running".to_string())
    }
}

#[tauri::command]
pub async fn portal_status() -> Result<Value, String> {
    let handle = SERVER_HANDLE.lock().await;
    if let Some(h) = handle.as_ref() {
        let local_ip = local_ip_address::local_ip()
            .map(|ip| ip.to_string())
            .unwrap_or_else(|_| "localhost".to_string());

        Ok(json!({
            "running": true,
            "port": h.port,
            "lan_url": format!("http://{}:{}", local_ip, h.port),
            "local_url": format!("http://localhost:{}", h.port),
        }))
    } else {
        Ok(json!({ "running": false }))
    }
}

#[cfg(test)]
mod portal_security_tests {
    use super::js_string_escape;

    #[test]
    fn escapes_values_for_single_quoted_inline_javascript() {
        let escaped = js_string_escape("abc'\"\\\n\r<&>\u{2028}\u{2029}");

        assert_eq!(escaped, "abc\\'\\\"\\\\\\n\\r\\x3c\\x26\\x3e\\u2028\\u2029");
        assert!(!escaped.contains("</script>"));
    }
}
