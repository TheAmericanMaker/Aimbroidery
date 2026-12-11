/**
 * Automation Rules Engine (Phase 18)
 *
 * "If X happens, do Y" — event-driven rule execution.
 *
 * Triggers: status_change is the only trigger the engine actually fires (via
 *   `fireTrigger`, called from statusLog). The other TriggerType values are
 *   retained only so legacy rows still type-check and render; they are no longer
 *   user-selectable (see AutomationRules.tsx) because nothing ever emitted them.
 * Actions: send_email, create_note, update_status, log_note
 */

import { query, execute } from "./database";
import { sendEmail } from "./email";

import { interpolate, buildSignature } from "./emailTemplates";
import { settingsRepo } from "./repositories";
import { recordSyncError } from "./syncHealth";
import {
  ActionPayload as ActionPayloadSchema,
  TriggerFilter as TriggerFilterSchema,
  safeParse as safeParseSchema,
} from "./schemas/automation";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TriggerType =
  | "status_change"
  // Reserved / legacy only — never emitted by any caller and not user-selectable.
  // Kept so pre-existing rows and getTriggerLabel() still type-check.
  | "invoice_created"
  | "inventory_low"
  | "order_overdue"
  | "design_approved";

export type ActionType =
  | "send_email"
  | "update_status"
  | "log_note";

export interface AutomationRule {
  id: number;
  name: string;
  enabled: number;
  trigger_type: TriggerType;
  trigger_entity: string | null;
  trigger_filter: string; // JSON
  action_type: ActionType;
  action_payload: string; // JSON
  cooldown_minutes: number;
  created_at: string;
  updated_at: string;
}

export interface AutomationExecution {
  id: number;
  rule_id: number;
  entity_type: string | null;
  entity_id: number | null;
  status: "success" | "failed" | "skipped";
  result: string | null;
  executed_at: string;
}

export interface TriggerFilter {
  entity_type?: string;
  old_status?: string;
  new_status?: string;
  [key: string]: unknown;
}

export interface ActionPayload {
  to_field?: string; // "customer_email"
  subject?: string;
  body?: string;
  new_status?: string;
  note?: string;
  [key: string]: unknown;
}

export interface TriggerContext {
  trigger_type: TriggerType;
  entity_type?: string;
  entity_id?: number;
  old_status?: string;
  new_status?: string;
  entity_data?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Rule CRUD
// ---------------------------------------------------------------------------

export async function getRules(): Promise<AutomationRule[]> {
  return query<AutomationRule>(
    "SELECT * FROM automation_rules ORDER BY created_at DESC"
  );
}

export async function getEnabledRules(): Promise<AutomationRule[]> {
  return query<AutomationRule>(
    "SELECT * FROM automation_rules WHERE enabled = 1 ORDER BY id"
  );
}

export async function getRuleById(id: number): Promise<AutomationRule | null> {
  const rows = await query<AutomationRule>(
    "SELECT * FROM automation_rules WHERE id = $1",
    [id]
  );
  return rows[0] ?? null;
}

export async function createRule(rule: {
  name: string;
  trigger_type: TriggerType;
  trigger_entity?: string;
  trigger_filter?: TriggerFilter;
  action_type: ActionType;
  action_payload?: ActionPayload;
  cooldown_minutes?: number;
}): Promise<number> {
  const result = await execute(
    `INSERT INTO automation_rules (name, trigger_type, trigger_entity, trigger_filter, action_type, action_payload, cooldown_minutes)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      rule.name,
      rule.trigger_type,
      rule.trigger_entity || null,
      JSON.stringify(rule.trigger_filter || {}),
      rule.action_type,
      JSON.stringify(rule.action_payload || {}),
      rule.cooldown_minutes ?? 60,
    ]
  );
  return (result as any)?.lastInsertId ?? 0;
}

export async function updateRule(
  id: number,
  updates: Partial<{
    name: string;
    enabled: number;
    trigger_type: TriggerType;
    trigger_entity: string | null;
    trigger_filter: TriggerFilter;
    action_type: ActionType;
    action_payload: ActionPayload;
    cooldown_minutes: number;
  }>
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (updates.name !== undefined) { sets.push(`name = $${idx++}`); params.push(updates.name); }
  if (updates.enabled !== undefined) { sets.push(`enabled = $${idx++}`); params.push(updates.enabled); }
  if (updates.trigger_type !== undefined) { sets.push(`trigger_type = $${idx++}`); params.push(updates.trigger_type); }
  if (updates.trigger_entity !== undefined) { sets.push(`trigger_entity = $${idx++}`); params.push(updates.trigger_entity); }
  if (updates.trigger_filter !== undefined) { sets.push(`trigger_filter = $${idx++}`); params.push(JSON.stringify(updates.trigger_filter)); }
  if (updates.action_type !== undefined) { sets.push(`action_type = $${idx++}`); params.push(updates.action_type); }
  if (updates.action_payload !== undefined) { sets.push(`action_payload = $${idx++}`); params.push(JSON.stringify(updates.action_payload)); }
  if (updates.cooldown_minutes !== undefined) { sets.push(`cooldown_minutes = $${idx++}`); params.push(updates.cooldown_minutes); }

  sets.push(`updated_at = datetime('now')`);
  params.push(id);

  await execute(
    `UPDATE automation_rules SET ${sets.join(", ")} WHERE id = $${idx}`,
    params
  );
}

export async function deleteRule(id: number): Promise<void> {
  await execute("DELETE FROM automation_executions WHERE rule_id = $1", [id]);
  await execute("DELETE FROM automation_rules WHERE id = $1", [id]);
}

export async function toggleRule(id: number, enabled: boolean): Promise<void> {
  await execute(
    "UPDATE automation_rules SET enabled = $1, updated_at = datetime('now') WHERE id = $2",
    [enabled ? 1 : 0, id]
  );
}

// ---------------------------------------------------------------------------
// Execution log
// ---------------------------------------------------------------------------

export async function getExecutionLog(limit = 50): Promise<(AutomationExecution & { rule_name: string })[]> {
  return query<AutomationExecution & { rule_name: string }>(
    `SELECT ae.*, ar.name as rule_name
     FROM automation_executions ae
     JOIN automation_rules ar ON ar.id = ae.rule_id
     ORDER BY ae.executed_at DESC
     LIMIT $1`,
    [limit]
  );
}

async function logExecution(
  ruleId: number,
  entityType: string | undefined,
  entityId: number | undefined,
  status: "success" | "failed" | "skipped",
  result: string
): Promise<void> {
  try {
    await execute(
      `INSERT INTO automation_executions (rule_id, entity_type, entity_id, status, result)
       VALUES ($1, $2, $3, $4, $5)`,
      [ruleId, entityType || null, entityId || null, status, result]
    );
  } catch {
    // Don't break automation for logging failures
  }
}

// ---------------------------------------------------------------------------
// Rate limiting (cooldown)
// ---------------------------------------------------------------------------

async function isOnCooldown(
  ruleId: number,
  entityId: number | undefined,
  cooldownMinutes: number
): Promise<boolean> {
  if (cooldownMinutes <= 0) return false;

  const rows = await query<{ count: number }>(
    `SELECT COUNT(*) as count FROM automation_executions
     WHERE rule_id = $1
       AND ($2 IS NULL OR entity_id = $2)
       AND status = 'success'
       AND executed_at > datetime('now', '-' || $3 || ' minutes')`,
    [ruleId, entityId ?? null, cooldownMinutes]
  );
  return (rows[0]?.count || 0) > 0;
}

// ---------------------------------------------------------------------------
// Trigger matching
// ---------------------------------------------------------------------------

export function matchesTrigger(rule: AutomationRule, context: TriggerContext): boolean {
  if (rule.trigger_type !== context.trigger_type) return false;

  const filter: TriggerFilter = parseTriggerFilter(rule.id, rule.trigger_filter);

  // Match entity type if specified — use dedicated column as authoritative,
  // fall back to JSON filter for backward compat (consolidates D1.6)
  const entityType = rule.trigger_entity || filter.entity_type;
  if (entityType && entityType !== context.entity_type) return false;

  // Match status filters for status_change triggers
  if (context.trigger_type === "status_change") {
    if (filter.old_status && filter.old_status !== context.old_status) return false;
    if (filter.new_status && filter.new_status !== context.new_status) return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// Action execution
// ---------------------------------------------------------------------------

async function executeAction(
  rule: AutomationRule,
  context: TriggerContext
): Promise<string> {
  const payload: ActionPayload = parseActionPayload(rule.id, rule.action_payload);

  switch (rule.action_type) {
    case "send_email":
      return await executeSendEmail(payload, context);
    case "update_status":
      return await executeUpdateStatus(payload, context);
    case "log_note":
      return await executeLogNote(payload, context);
    default:
      return `Unknown action type: ${rule.action_type}`;
  }
}

async function executeSendEmail(
  payload: ActionPayload,
  context: TriggerContext
): Promise<string> {
  // Resolve recipient email
  let toEmail = "";
  let toName = "";

  if (context.entity_data) {
    toEmail = String(context.entity_data.customer_email || "");
    toName = String(context.entity_data.customer_name || "");
  }

  if (!toEmail) return "No recipient email available";

  // Build variables for template interpolation
  const bizInfo = await settingsRepo.getMultiple([
    "business_name", "business_email", "business_phone",
  ]);
  const vars: Record<string, string> = {
    customer_name: toName,
    entity_type: context.entity_type || "",
    entity_id: String(context.entity_id || ""),
    old_status: context.old_status || "",
    new_status: context.new_status || "",
    business_signature: buildSignature({
      business_name: bizInfo.business_name || "",
      business_email: bizInfo.business_email || "",
      business_phone: bizInfo.business_phone || "",
    }),
  };

  // Merge entity data into vars
  if (context.entity_data) {
    for (const [k, v] of Object.entries(context.entity_data)) {
      if (typeof v === "string" || typeof v === "number") {
        vars[k] = String(v);
      }
    }
  }

  const subject = interpolate(payload.subject || "Notification from {{business_name}}", vars);
  const body = interpolate(payload.body || "This is an automated notification.", vars);

  const result = await sendEmail({
    to: toEmail,
    toName,
    subject,
    body,
    entityType: context.entity_type,
    entityId: context.entity_id,
  });

  return result.sent
    ? `Email sent to ${toEmail}`
    : `Email ${result.method}: ${result.error || "opened in mail client"}`;
}

async function executeUpdateStatus(
  payload: ActionPayload,
  context: TriggerContext
): Promise<string> {
  if (!payload.new_status || !context.entity_id || !context.entity_type) {
    return "Missing status or entity for update_status action";
  }

  if (context.entity_type === "order") {
    // Get current status for audit trail
    const rows = await query<{ status: string }>(
      "SELECT status FROM orders WHERE id = $1",
      [context.entity_id]
    );
    const oldStatus = rows[0]?.status || context.old_status || "unknown";

    await execute(
      "UPDATE orders SET status = $1, updated_at = datetime('now') WHERE id = $2",
      [payload.new_status, context.entity_id]
    );

    // Write audit log row — automated status changes must be tracked (fixes D1.2)
    // Note: user_id is null for automation-driven changes
    try {
      await execute(
        `INSERT INTO status_changes (entity_type, entity_id, old_status, new_status)
         VALUES ($1, $2, $3, $4)`,
        [
          "order",
          context.entity_id,
          oldStatus,
          payload.new_status,
        ]
      );
    } catch {
      // Don't fail the status update if audit logging fails
      console.error(`Failed to write audit log for automated status change on order ${context.entity_id}`);
    }

    return `Order ${context.entity_id} status updated to ${payload.new_status}`;
  }

  return `update_status not supported for ${context.entity_type}`;
}

async function executeLogNote(
  payload: ActionPayload,
  context: TriggerContext
): Promise<string> {
  const note = interpolate(payload.note || "Automation triggered", {
    entity_type: context.entity_type || "",
    entity_id: String(context.entity_id || ""),
    old_status: context.old_status || "",
    new_status: context.new_status || "",
  });

  // Log as a status change with a note
  await execute(
    `INSERT INTO status_changes (entity_type, entity_id, old_status, new_status)
     VALUES ($1, $2, $3, $4)`,
    [
      context.entity_type || "order",
      context.entity_id || 0,
      context.old_status || "automation",
      `note:${note.slice(0, 200)}`,
    ]
  );

  return `Note logged: ${note.slice(0, 100)}`;
}

// ---------------------------------------------------------------------------
// Main trigger processor — called when events happen
// ---------------------------------------------------------------------------

/**
 * Process all enabled rules that match the given trigger context.
 * Called by status change hooks, invoice creation, etc.
 */
export async function fireTrigger(context: TriggerContext): Promise<void> {

  try {
    const rules = await getEnabledRules();

    for (const rule of rules) {
      if (!matchesTrigger(rule, context)) continue;

      // Rate limiting
      const onCooldown = await isOnCooldown(rule.id, context.entity_id, rule.cooldown_minutes);
      if (onCooldown) {
        await logExecution(rule.id, context.entity_type, context.entity_id, "skipped", "Cooldown active");
        continue;
      }

      try {
        const result = await executeAction(rule, context);
        await logExecution(rule.id, context.entity_type, context.entity_id, "success", result);
      } catch (err: any) {
        await logExecution(rule.id, context.entity_type, context.entity_id, "failed", err.message || "Unknown error");
        recordSyncError(
          "automation",
          `Rule "${rule.name}" failed: ${err.message || "Unknown error"}`,
        );
      }
    }
  } catch (err) {
    // Don't break the main flow for automation errors — but do log them (fixes D2.3)
    console.error("Automation engine error in fireTrigger:", err);
    recordSyncError("automation", err);
  }
}

// ---------------------------------------------------------------------------
// Pre-built rule templates
// ---------------------------------------------------------------------------

export interface RuleTemplate {
  name: string;
  description: string;
  trigger_type: TriggerType;
  trigger_entity?: string;
  trigger_filter: TriggerFilter;
  action_type: ActionType;
  action_payload: ActionPayload;
}

export const RULE_TEMPLATES: RuleTemplate[] = [
  {
    name: "Email customer when order completed",
    description: "Automatically send a notification email when an order is marked as completed.",
    trigger_type: "status_change",
    trigger_entity: "order",
    trigger_filter: { new_status: "completed" },
    action_type: "send_email",
    action_payload: {
      subject: "Your order {{order_number}} is complete!",
      body: "Hi {{customer_name}},\n\nGreat news! Your order {{order_number}} has been completed and is ready for pickup/delivery.\n\n{{business_signature}}",
    },
  },
  {
    name: "Email customer when order delivered",
    description: "Send a follow-up email when an order is marked as delivered.",
    trigger_type: "status_change",
    trigger_entity: "order",
    trigger_filter: { new_status: "delivered" },
    action_type: "send_email",
    action_payload: {
      subject: "Order {{order_number}} has been delivered",
      body: "Hi {{customer_name}},\n\nYour order {{order_number}} has been delivered. We hope you love it!\n\nPlease don't hesitate to reach out if you have any questions.\n\n{{business_signature}}",
    },
  },
  {
    name: "Email customer when design approved",
    description: "Notify the customer that their design has been approved and is moving to production.",
    trigger_type: "status_change",
    trigger_entity: "design",
    trigger_filter: { new_status: "approved" },
    action_type: "send_email",
    action_payload: {
      subject: "Design approved: {{design_name}}",
      body: "Hi {{customer_name}},\n\nYour design \"{{design_name}}\" has been approved! We'll begin production shortly.\n\n{{business_signature}}",
    },
  },
  {
    name: "Auto-advance to in_production on approval",
    description: "When an order is approved, automatically move it to 'In Production' status.",
    trigger_type: "status_change",
    trigger_entity: "order",
    trigger_filter: { new_status: "approved" },
    action_type: "update_status",
    action_payload: { new_status: "in_production" },
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function safeParseJSON(str: string): unknown {
  try {
    return JSON.parse(str);
  } catch {
    return {};
  }
}

/**
 * Parse and validate a rule's trigger_filter JSON blob. Never throws —
 * malformed payloads return an empty filter and are reported to the
 * sync-health store so the owner sees which rule is broken.
 */
function parseTriggerFilter(ruleId: number, raw: string): TriggerFilter {
  const parsed = safeParseSchema(TriggerFilterSchema, safeParseJSON(raw));
  if (!parsed.ok) {
    recordSyncError(
      "automation",
      `Rule ${ruleId} trigger_filter is malformed: ${parsed.error}`,
    );
    return {};
  }
  // Schema and local interface are structurally compatible; the cast
  // bridges zod's inferred type (no explicit index signature) with the
  // interface's open shape.
  return (parsed.value ?? {}) as TriggerFilter;
}

/**
 * Parse and validate a rule's action_payload JSON blob. Same failure
 * semantics as `parseTriggerFilter`.
 */
function parseActionPayload(ruleId: number, raw: string): ActionPayload {
  const parsed = safeParseSchema(ActionPayloadSchema, safeParseJSON(raw));
  if (!parsed.ok) {
    recordSyncError(
      "automation",
      `Rule ${ruleId} action_payload is malformed: ${parsed.error}`,
    );
    return {};
  }
  return parsed.value as ActionPayload;
}

/** Trigger label for display. */
export function getTriggerLabel(type: TriggerType): string {
  const labels: Record<TriggerType, string> = {
    status_change: "Status Change",
    invoice_created: "Invoice Created",
    inventory_low: "Inventory Low",
    order_overdue: "Order Overdue",
    design_approved: "Design Approved",
  };
  return labels[type] || type;
}

/** Action label for display. */
export function getActionLabel(type: ActionType): string {
  const labels: Record<ActionType, string> = {
    send_email: "Send Email",
    update_status: "Update Status",
    log_note: "Log a Note",
  };
  return labels[type] || type;
}
