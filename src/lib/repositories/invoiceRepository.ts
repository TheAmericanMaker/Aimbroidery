import { query, execute } from "../database";
import { syncInvoice } from "../portalSync";

// Types
export interface InvoiceListItem {
  id: number;
  invoice_number: string;
  order_id: number | null;
  order_number: string | null;
  customer_id: number;
  customer_name: string;
  status: string;
  subtotal: number;
  total: number;
  issue_date: string | null;
  due_date: string | null;
  paid_date: string | null;
  created_at: string;
}

export interface Invoice {
  id: number;
  invoice_number: string;
  order_id: number | null;
  customer_id: number;
  status: string;
  subtotal: number;
  tax_rate: number;
  tax_amount: number;
  discount: number;
  total: number;
  issue_date: string | null;
  due_date: string | null;
  paid_date: string | null;
  payment_method: string | null;
  notes: string | null;
  card_fee_rate: number;
  card_fee_amount: number;
  created_by?: number | null;
  created_at: string;
  updated_at: string;
}

export interface InvoiceLineItem {
  id: number;
  invoice_id: number;
  description: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

export async function getAll(): Promise<InvoiceListItem[]> {
  return await query<InvoiceListItem>(
    `SELECT i.*, c.name as customer_name, o.order_number FROM invoices i JOIN customers c ON c.id = i.customer_id LEFT JOIN orders o ON o.id = i.order_id WHERE i.deleted_at IS NULL ORDER BY i.created_at DESC`
  );
}

export async function getById(id: number): Promise<Invoice | undefined> {
  const rows = await query<Invoice>(
    `SELECT * FROM invoices WHERE id = $1`,
    [id]
  );
  return rows[0] ?? undefined;
}

export async function getLineItems(invoiceId: number): Promise<InvoiceLineItem[]> {
  return await query<InvoiceLineItem>(
    `SELECT * FROM invoice_line_items WHERE invoice_id = $1`,
    [invoiceId]
  );
}

export async function count(): Promise<number> {
  const rows = await query<{ count: number }>(
    `SELECT COUNT(*) as count FROM invoices WHERE deleted_at IS NULL`
  );
  return rows[0]?.count ?? 0;
}

export async function outstandingTotal(): Promise<number> {
  const rows = await query<{ total: number | null }>(
    `SELECT SUM(total) as total FROM invoices WHERE deleted_at IS NULL AND status IN ('sent','overdue')`
  );
  return rows[0].total ?? 0;
}

export async function create(data: Omit<Invoice, "id" | "created_at" | "updated_at">): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO invoices (invoice_number, order_id, customer_id, status, subtotal, tax_rate, tax_amount, discount, total, issue_date, due_date, paid_date, payment_method, notes, card_fee_rate, card_fee_amount, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
    [
      data.invoice_number,
      data.order_id,
      data.customer_id,
      data.status,
      data.subtotal,
      data.tax_rate,
      data.tax_amount,
      data.discount,
      data.total,
      data.issue_date,
      data.due_date,
      data.paid_date,
      data.payment_method,
      data.notes,
      data.card_fee_rate,
      data.card_fee_amount,
      data.created_by ?? null,
    ]
  );
  syncInvoice(result.lastInsertId).catch(() => {});
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: Omit<Invoice, "id" | "created_at" | "updated_at">): Promise<void> {
  await execute(
    `UPDATE invoices SET invoice_number=$1, order_id=$2, customer_id=$3, status=$4, subtotal=$5, tax_rate=$6, tax_amount=$7, discount=$8, total=$9, issue_date=$10, due_date=$11, paid_date=$12, payment_method=$13, notes=$14, card_fee_rate=$15, card_fee_amount=$16, updated_at=datetime('now') WHERE id=$17`,
    [
      data.invoice_number,
      data.order_id,
      data.customer_id,
      data.status,
      data.subtotal,
      data.tax_rate,
      data.tax_amount,
      data.discount,
      data.total,
      data.issue_date,
      data.due_date,
      data.paid_date,
      data.payment_method,
      data.notes,
      data.card_fee_rate,
      data.card_fee_amount,
      id,
    ]
  );
  syncInvoice(id).catch(() => {});
}

export async function remove(id: number): Promise<void> {
  await execute(
    "UPDATE invoices SET deleted_at = datetime('now') WHERE id = $1",
    [id]
  );
}

export async function restore(id: number): Promise<void> {
  await execute("UPDATE invoices SET deleted_at = NULL WHERE id = $1", [id]);
}

export async function permanentlyDelete(id: number): Promise<void> {
  await execute("DELETE FROM invoice_line_items WHERE invoice_id = $1", [id]);
  await execute("DELETE FROM invoices WHERE id = $1", [id]);
}

export async function createLineItem(invoiceId: number, item: Omit<InvoiceLineItem, "id" | "invoice_id">): Promise<void> {
  await execute(
    `INSERT INTO invoice_line_items (invoice_id, description, quantity, unit_price, amount) VALUES ($1,$2,$3,$4,$5)`,
    [invoiceId, item.description, item.quantity, item.unit_price, item.amount]
  );
}

export async function deleteLineItemsByInvoiceId(invoiceId: number): Promise<void> {
  await execute(
    `DELETE FROM invoice_line_items WHERE invoice_id = $1`,
    [invoiceId]
  );
}

export async function updateStatus(id: number, status: string): Promise<void> {
  await execute(
    "UPDATE invoices SET status = $1, updated_at = datetime('now') WHERE id = $2",
    [status, id]
  );
  syncInvoice(id).catch(() => {});
}

export async function markSent(id: number, issueDate: string): Promise<void> {
  await execute(
    "UPDATE invoices SET status = 'sent', issue_date = COALESCE(issue_date, $1), updated_at = datetime('now') WHERE id = $2",
    [issueDate, id]
  );
  syncInvoice(id).catch(() => {});
}

export async function recordPayment(id: number, paidDate: string, paymentMethod: string | null): Promise<void> {
  await execute(
    "UPDATE invoices SET status = 'paid', paid_date = $1, payment_method = $2, updated_at = datetime('now') WHERE id = $3",
    [paidDate, paymentMethod, id]
  );
  syncInvoice(id).catch(() => {});
}

export async function getQbSyncStatus(id: number): Promise<{ qb_sync_status: string; qb_id: string | null; qb_synced_at: string | null } | undefined> {
  const rows = await query<{ qb_sync_status: string; qb_id: string | null; qb_synced_at: string | null }>(
    "SELECT qb_sync_status, qb_id, qb_synced_at FROM invoices WHERE id = $1",
    [id]
  );
  return rows[0] ?? undefined;
}

export async function updateQbSync(id: number, qbSyncStatus: string, qbId: string | null, qbSyncedAt: string | null): Promise<void> {
  await execute(
    "UPDATE invoices SET qb_sync_status = $1, qb_id = $2, qb_synced_at = $3, updated_at = datetime('now') WHERE id = $4",
    [qbSyncStatus, qbId, qbSyncedAt, id]
  );
}

export async function totalInvoicedCents(): Promise<number> {
  const rows = await query<{ total: number | null }>(
    `SELECT COALESCE(SUM(CAST(total * 100 AS INTEGER)), 0) as total FROM invoices WHERE deleted_at IS NULL AND status != 'cancelled'`
  );
  return rows[0].total ?? 0;
}

export async function getAllForExport(): Promise<Record<string, unknown>[]> {
  return await query<Record<string, unknown>>(
    `SELECT i.invoice_number, c.name as customer_name, o.order_number, i.status,
            i.subtotal, i.tax_rate, i.tax_amount, i.discount, i.total,
            i.issue_date, i.due_date, i.paid_date, i.payment_method, i.notes
     FROM invoices i LEFT JOIN customers c ON i.customer_id = c.id LEFT JOIN orders o ON i.order_id = o.id
     WHERE i.deleted_at IS NULL
     ORDER BY i.issue_date DESC`
  );
}