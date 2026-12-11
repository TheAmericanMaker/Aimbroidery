import { execute, query } from "./database";
import { fireTrigger } from "./automationEngine";

export type EntityType = "order" | "invoice" | "design" | "design_approval";

export interface StatusChange {
  id: number;
  entity_type: string;
  entity_id: number;
  old_status: string;
  new_status: string;
  changed_at: string;
  user_id: number | null;
  user_display_name?: string;
}

export async function logStatusChange(
  entityType: EntityType,
  entityId: number,
  oldStatus: string,
  newStatus: string,
  userId?: number | null
): Promise<void> {
  if (oldStatus === newStatus) return;
  await execute(
    `INSERT INTO status_changes (entity_type, entity_id, old_status, new_status, user_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [entityType, entityId, oldStatus, newStatus, userId ?? null]
  );

  // Fire automation rules (non-blocking)
  fetchEntityData(entityType, entityId).then((entityData) => {
    fireTrigger({
      trigger_type: "status_change",
      entity_type: entityType,
      entity_id: entityId,
      old_status: oldStatus,
      new_status: newStatus,
      entity_data: entityData,
    });
  }).catch(() => {});
}

async function fetchEntityData(
  entityType: EntityType,
  entityId: number
): Promise<Record<string, unknown>> {
  try {
    if (entityType === "order") {
      const rows = await query<Record<string, unknown>>(
        `SELECT o.*, c.name as customer_name, c.email as customer_email
         FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
         WHERE o.id = $1`,
        [entityId]
      );
      return rows[0] || {};
    }
    if (entityType === "design") {
      const rows = await query<Record<string, unknown>>(
        `SELECT d.*, c.name as customer_name, c.email as customer_email
         FROM designs d LEFT JOIN customers c ON c.id = d.customer_id
         WHERE d.id = $1`,
        [entityId]
      );
      return rows[0] || {};
    }
    if (entityType === "invoice") {
      const rows = await query<Record<string, unknown>>(
        `SELECT i.*, c.name as customer_name, c.email as customer_email
         FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id
         WHERE i.id = $1`,
        [entityId]
      );
      return rows[0] || {};
    }
  } catch {
    // Non-critical
  }
  return {};
}

export async function getStatusHistory(
  entityType: EntityType,
  entityId: number
): Promise<StatusChange[]> {
  return query<StatusChange>(
    `SELECT sc.*, u.display_name AS user_display_name
     FROM status_changes sc
     LEFT JOIN users u ON sc.user_id = u.id
     WHERE sc.entity_type = $1 AND sc.entity_id = $2
     ORDER BY sc.changed_at DESC`,
    [entityType, entityId]
  );
}
