import { openUrl } from "@tauri-apps/plugin-opener";
import { query, execute } from "./database";
import { getTemplate, interpolate, buildSignature } from "./emailTemplates";
import { credentialVault } from "./credentialVault";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SmtpConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  tls: string;
  from_name: string;
  from_email: string;
}

export interface SendEmailResult {
  success: boolean;
  message: string;
}

interface BusinessInfo {
  business_name: string;
  business_email: string;
  business_phone: string;
}

export interface EmailSendOptions {
  to: string;
  toName?: string;
  subject: string;
  body: string;
  /** For logging: template type used */
  templateType?: string;
  /** For logging: related entity (order, design, invoice) */
  entityType?: string;
  entityId?: number;
}

// ---------------------------------------------------------------------------
// SMTP config helpers
// ---------------------------------------------------------------------------

const SMTP_KEYS = [
  "smtp_host",
  "smtp_port",
  "smtp_username",
  "smtp_password",
  "smtp_tls",
  "smtp_from_name",
  "smtp_from_email",
] as const;

/** Load SMTP configuration from settings. Returns null if not configured. */
export async function getSmtpConfig(): Promise<SmtpConfig | null> {
  const vals = await credentialVault.getMultiple([...SMTP_KEYS]);
  if (!vals.smtp_host || !vals.smtp_from_email) return null;
  return {
    host: vals.smtp_host,
    port: parseInt(vals.smtp_port) || 587,
    username: vals.smtp_username || "",
    password: vals.smtp_password || "",
    tls: vals.smtp_tls || "starttls",
    from_name: vals.smtp_from_name || "",
    from_email: vals.smtp_from_email,
  };
}

/** Check if SMTP is configured (non-empty host + from_email). */
export async function isSmtpConfigured(): Promise<boolean> {
  const config = await getSmtpConfig();
  return config !== null;
}

// ---------------------------------------------------------------------------
// Core send function: SMTP with mailto fallback
// ---------------------------------------------------------------------------

/**
 * Send an email via SMTP if configured, otherwise open mailto link.
 * Returns { sent: true } for SMTP, { sent: false } for mailto fallback.
 */
export async function sendEmail(
  opts: EmailSendOptions
): Promise<{ sent: boolean; method: "smtp" | "mailto"; error?: string }> {
  const config = await getSmtpConfig();

  if (!config) {
    // Fallback to mailto
    const mailto = `mailto:${encodeURIComponent(opts.to)}?subject=${encodeURIComponent(opts.subject)}&body=${encodeURIComponent(opts.body)}`;
    await openUrl(mailto);
    return { sent: false, method: "mailto" };
  }

  try {
    // Try to invoke Tauri SMTP command
    const { invoke } = await import("@tauri-apps/api/core");
    const result = await invoke<SendEmailResult>("send_email", {
      request: {
        config,
        to_email: opts.to,
        to_name: opts.toName || null,
        subject: opts.subject,
        body: opts.body,
      },
    });

    // Log to email_log table
    await logEmail({
      ...opts,
      status: result.success ? "sent" : "failed",
      errorMessage: result.success ? undefined : result.message,
    });

    if (!result.success) {
      return { sent: false, method: "smtp", error: result.message };
    }
    return { sent: true, method: "smtp" };
  } catch (err: any) {
    // If Tauri invoke fails (e.g. command not available in dev), fall back to mailto
    const mailto = `mailto:${encodeURIComponent(opts.to)}?subject=${encodeURIComponent(opts.subject)}&body=${encodeURIComponent(opts.body)}`;
    await openUrl(mailto);
    return { sent: false, method: "mailto", error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Test SMTP connection
// ---------------------------------------------------------------------------

export async function testSmtpConnection(config: SmtpConfig): Promise<{ ok: boolean; message: string }> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const result = await invoke<SendEmailResult>("test_smtp_connection", { config });
    return { ok: result.success, message: result.message };
  } catch (err: any) {
    return { ok: false, message: err.message || "Failed to test connection" };
  }
}

// ---------------------------------------------------------------------------
// Email history logging
// ---------------------------------------------------------------------------

async function logEmail(opts: {
  to: string;
  toName?: string;
  subject: string;
  body: string;
  templateType?: string;
  entityType?: string;
  entityId?: number;
  status: "sent" | "failed";
  errorMessage?: string;
}): Promise<void> {
  try {
    await execute(
      `INSERT INTO email_log (recipient_email, recipient_name, subject, body, template_type, entity_type, entity_id, status, error_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        opts.to,
        opts.toName || null,
        opts.subject,
        opts.body,
        opts.templateType || null,
        opts.entityType || null,
        opts.entityId || null,
        opts.status,
        opts.errorMessage || null,
      ]
    );
  } catch {
    // Logging failure should not break email sending
  }
}

export interface EmailLogEntry {
  id: number;
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  body: string;
  template_type: string | null;
  entity_type: string | null;
  entity_id: number | null;
  status: string;
  error_message: string | null;
  sent_by: number | null;
  sent_at: string;
}

/** Get email history, newest first. */
export async function getEmailHistory(limit = 50, offset = 0): Promise<EmailLogEntry[]> {
  return query<EmailLogEntry>(
    "SELECT * FROM email_log ORDER BY sent_at DESC LIMIT $1 OFFSET $2",
    [limit, offset]
  );
}

/** Get emails related to a specific entity. */
export async function getEntityEmails(
  entityType: string,
  entityId: number
): Promise<EmailLogEntry[]> {
  return query<EmailLogEntry>(
    "SELECT * FROM email_log WHERE entity_type = $1 AND entity_id = $2 ORDER BY sent_at DESC",
    [entityType, entityId]
  );
}

// ---------------------------------------------------------------------------
// Business info helper
// ---------------------------------------------------------------------------

async function getBusinessInfo(): Promise<BusinessInfo> {
  const rows = await query<{ key: string; value: string }>(
    "SELECT * FROM settings WHERE key IN ('business_name', 'business_email', 'business_phone')"
  );
  const info: Record<string, string> = {};
  for (const r of rows) info[r.key] = r.value;
  return {
    business_name: info.business_name || "Your Business",
    business_email: info.business_email || "",
    business_phone: info.business_phone || "",
  };
}

// ---------------------------------------------------------------------------
// High-level send functions (used by detail pages)
// ---------------------------------------------------------------------------

/**
 * Send (or open mailto) a proof email for a design.
 */
export async function sendProofEmail(params: {
  customerEmail: string;
  customerName: string;
  designName: string;
  versionLabel: string;
  designId?: number;
}): Promise<{ sent: boolean; method: "smtp" | "mailto"; error?: string }> {
  const [biz, template] = await Promise.all([
    getBusinessInfo(),
    getTemplate("proof_request"),
  ]);

  const vars: Record<string, string> = {
    customer_name: params.customerName,
    design_name: params.designName,
    version: params.versionLabel,
    business_signature: buildSignature(biz),
  };

  const subject = template
    ? interpolate(template.subject_template, vars)
    : `Design Proof: ${params.designName} (${params.versionLabel})`;

  const body = template
    ? interpolate(template.body_template, vars)
    : [
        `Hi ${params.customerName},`,
        "",
        `Please find attached the design proof for "${params.designName}" (${params.versionLabel}).`,
        "",
        "Please review and let us know if you'd like to:",
        "- Approve the design as-is",
        "- Request revisions (please describe what changes you'd like)",
        "",
        "We look forward to hearing from you!",
        "",
        buildSignature(biz),
      ].join("\n");

  return sendEmail({
    to: params.customerEmail,
    toName: params.customerName,
    subject,
    body,
    templateType: "proof_request",
    entityType: "design",
    entityId: params.designId,
  });
}

/**
 * Send (or open mailto) an order status notification email.
 */
export async function sendOrderStatusEmail(params: {
  customerEmail: string;
  customerName: string;
  orderNumber: string;
  newStatus: string;
  orderId?: number;
}): Promise<{ sent: boolean; method: "smtp" | "mailto"; error?: string }> {
  const [biz, template] = await Promise.all([
    getBusinessInfo(),
    getTemplate(`order_status_${params.newStatus}` as Parameters<typeof getTemplate>[0]),
  ]);

  const vars: Record<string, string> = {
    customer_name: params.customerName,
    order_number: params.orderNumber,
    status: params.newStatus,
    business_signature: buildSignature(biz),
  };

  const statusLabels: Record<string, string> = {
    quote: "Quote Ready",
    approved: "Order Approved",
    in_production: "In Production",
    completed: "Order Complete",
    delivered: "Order Delivered",
  };

  const subject = template
    ? interpolate(template.subject_template, vars)
    : `Order ${params.orderNumber} — ${statusLabels[params.newStatus] || params.newStatus}`;

  const body = template
    ? interpolate(template.body_template, vars)
    : [
        `Hi ${params.customerName},`,
        "",
        `The status of your order ${params.orderNumber} has been updated to: ${params.newStatus.replace(/_/g, " ")}.`,
        "",
        "If you have any questions, please don't hesitate to reach out.",
        "",
        buildSignature(biz),
      ].join("\n");

  return sendEmail({
    to: params.customerEmail,
    toName: params.customerName,
    subject,
    body,
    templateType: `order_status_${params.newStatus}`,
    entityType: "order",
    entityId: params.orderId,
  });
}
