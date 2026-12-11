import { query, execute } from "../database";

// Types

export interface CalendarEvent {
  id: number;
  title: string;
  description: string | null;
  event_date: string;
  event_end_date: string | null;
  event_time: string | null;
  event_end_time: string | null;
  all_day: number;
  color: string;
  category: string;
  recurrence: string | null;
  linked_entity_type: string | null;
  linked_entity_id: number | null;
  created_by: number | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CalendarEventCreateData {
  title: string;
  description?: string | null;
  event_date: string;
  event_end_date?: string | null;
  event_time?: string | null;
  event_end_time?: string | null;
  all_day: number;
  color: string;
  category: string;
  linked_entity_type?: string | null;
  linked_entity_id?: number | null;
  created_by?: number | null;
}

export interface CalendarEventUpdateData {
  title: string;
  description?: string | null;
  event_date: string;
  event_end_date?: string | null;
  event_time?: string | null;
  event_end_time?: string | null;
  all_day: number;
  color: string;
  category: string;
}

export type EventSource =
  | "custom"
  | "order_due"
  | "order_start"
  | "invoice_due"
  | "invoice_issue"
  | "approval_sent"
  | "sew_out";

export interface AggregatedCalendarItem {
  id: number;
  title: string;
  event_date: string;
  event_end_date: string | null;
  event_time: string | null;
  event_end_time: string | null;
  all_day: number;
  color: string;
  category: string;
  source: EventSource;
  linked_entity_type: string | null;
  linked_entity_id: number | null;
}

// --- Queries ---

export async function getById(id: number): Promise<CalendarEvent | undefined> {
  const rows = await query<CalendarEvent>(
    `SELECT * FROM calendar_events WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
  return rows[0] ?? undefined;
}

export async function getByDateRange(startDate: string, endDate: string): Promise<CalendarEvent[]> {
  return await query<CalendarEvent>(
    `SELECT * FROM calendar_events
     WHERE deleted_at IS NULL
       AND event_date <= $2
       AND COALESCE(event_end_date, event_date) >= $1
     ORDER BY event_date ASC, event_time ASC NULLS FIRST`,
    [startDate, endDate]
  );
}

export async function getAggregatedEvents(startDate: string, endDate: string): Promise<AggregatedCalendarItem[]> {
  return await query<AggregatedCalendarItem>(
    `SELECT id, title, event_date, event_end_date, event_time, event_end_time, all_day, color, category,
            'custom' as source, linked_entity_type, linked_entity_id
     FROM calendar_events
     WHERE deleted_at IS NULL
       AND event_date <= $2
       AND COALESCE(event_end_date, event_date) >= $1

     UNION ALL

     SELECT id, 'Due: ' || order_number as title, due_date as event_date, NULL as event_end_date,
            NULL as event_time, NULL as event_end_time, 1 as all_day, 'blue' as color, 'deadline' as category,
            'order_due' as source, 'order' as linked_entity_type, id as linked_entity_id
     FROM orders
     WHERE deleted_at IS NULL AND due_date IS NOT NULL
       AND due_date >= $1 AND due_date <= $2

     UNION ALL

     SELECT id, 'Order: ' || order_number as title, order_date as event_date, NULL as event_end_date,
            NULL as event_time, NULL as event_end_time, 1 as all_day, 'cyan' as color, 'other' as category,
            'order_start' as source, 'order' as linked_entity_type, id as linked_entity_id
     FROM orders
     WHERE deleted_at IS NULL AND order_date IS NOT NULL
       AND order_date >= $1 AND order_date <= $2

     UNION ALL

     SELECT id, 'Invoice Due: #' || invoice_number as title, due_date as event_date, NULL as event_end_date,
            NULL as event_time, NULL as event_end_time, 1 as all_day, 'green' as color, 'deadline' as category,
            'invoice_due' as source, 'invoice' as linked_entity_type, id as linked_entity_id
     FROM invoices
     WHERE deleted_at IS NULL AND due_date IS NOT NULL
       AND due_date >= $1 AND due_date <= $2

     UNION ALL

     SELECT id, 'Invoice Issued: #' || invoice_number as title, issue_date as event_date, NULL as event_end_date,
            NULL as event_time, NULL as event_end_time, 1 as all_day, 'emerald' as color, 'other' as category,
            'invoice_issue' as source, 'invoice' as linked_entity_type, id as linked_entity_id
     FROM invoices
     WHERE deleted_at IS NULL AND issue_date IS NOT NULL
       AND issue_date >= $1 AND issue_date <= $2

     UNION ALL

     SELECT da.id, 'Approval Sent' as title, da.sent_date as event_date, NULL as event_end_date,
            NULL as event_time, NULL as event_end_time, 1 as all_day, 'yellow' as color, 'other' as category,
            'approval_sent' as source, 'design_approval' as linked_entity_type, da.id as linked_entity_id
     FROM design_approvals da
     WHERE da.sent_date IS NOT NULL
       AND da.sent_date >= $1 AND da.sent_date <= $2

     UNION ALL

     SELECT so.id, 'Sew-Out' as title, date(so.created_at) as event_date, NULL as event_end_date,
            NULL as event_time, NULL as event_end_time, 1 as all_day, 'purple' as color, 'other' as category,
            'sew_out' as source, 'sew_out' as linked_entity_type, so.id as linked_entity_id
     FROM sew_outs so
     WHERE date(so.created_at) >= $1 AND date(so.created_at) <= $2

     ORDER BY event_date ASC, event_time ASC`,
    [startDate, endDate]
  );
}

export async function create(data: CalendarEventCreateData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO calendar_events (title, description, event_date, event_end_date,
      event_time, event_end_time, all_day, color, category,
      linked_entity_type, linked_entity_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      data.title, data.description ?? null, data.event_date, data.event_end_date ?? null,
      data.event_time ?? null, data.event_end_time ?? null, data.all_day, data.color, data.category,
      data.linked_entity_type ?? null, data.linked_entity_id ?? null, data.created_by ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: CalendarEventUpdateData): Promise<void> {
  await execute(
    `UPDATE calendar_events SET title=$1, description=$2, event_date=$3, event_end_date=$4,
      event_time=$5, event_end_time=$6, all_day=$7, color=$8, category=$9,
      updated_at=datetime('now') WHERE id=$10`,
    [
      data.title, data.description ?? null, data.event_date, data.event_end_date ?? null,
      data.event_time ?? null, data.event_end_time ?? null, data.all_day, data.color, data.category,
      id,
    ]
  );
}

export async function remove(id: number): Promise<void> {
  await execute(
    `UPDATE calendar_events SET deleted_at = datetime('now') WHERE id = $1`,
    [id]
  );
}

export async function restore(id: number): Promise<void> {
  await execute(
    `UPDATE calendar_events SET deleted_at = NULL WHERE id = $1`,
    [id]
  );
}

export async function permanentlyDelete(id: number): Promise<void> {
  await execute(`DELETE FROM calendar_events WHERE id = $1`, [id]);
}

export async function search(term: string): Promise<Pick<CalendarEvent, "id" | "title" | "event_date" | "category">[]> {
  return await query(
    `SELECT id, title, event_date, category FROM calendar_events
     WHERE deleted_at IS NULL AND (title LIKE $1 OR description LIKE $1)
     ORDER BY event_date DESC LIMIT 20`,
    [`%${term}%`]
  );
}