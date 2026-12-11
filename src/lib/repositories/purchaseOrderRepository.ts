import { query, execute } from "../database";

export type POStatus = "draft" | "ordered" | "partial" | "received" | "cancelled";

export interface PurchaseOrder {
  id: number;
  po_number: string;
  supplier: string;
  status: POStatus;
  order_date: string | null;
  expected_date: string | null;
  received_date: string | null;
  notes: string | null;
  total_cost: number;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface POItem {
  id: number;
  purchase_order_id: number;
  thread_spool_id: number | null;
  supply_id: number | null;
  quantity_ordered: number;
  quantity_received: number;
  unit_cost: number | null;
  notes: string | null;
}

export interface POItemWithDetails extends POItem {
  item_name: string;
  item_brand: string | null;
  item_type: "thread" | "supply";
}

export interface POListItem extends PurchaseOrder {
  item_count: number;
  items_received: number;
}

export async function getAll(): Promise<POListItem[]> {
  return await query<POListItem>(
    `SELECT po.*,
       (SELECT COUNT(*) FROM purchase_order_items WHERE purchase_order_id = po.id) as item_count,
       (SELECT COUNT(*) FROM purchase_order_items WHERE purchase_order_id = po.id AND quantity_received >= quantity_ordered) as items_received
     FROM purchase_orders po
     ORDER BY po.created_at DESC`
  );
}

export async function getActive(): Promise<POListItem[]> {
  return await query<POListItem>(
    `SELECT po.*,
       (SELECT COUNT(*) FROM purchase_order_items WHERE purchase_order_id = po.id) as item_count,
       (SELECT COUNT(*) FROM purchase_order_items WHERE purchase_order_id = po.id AND quantity_received >= quantity_ordered) as items_received
     FROM purchase_orders po
     WHERE po.status IN ('draft', 'ordered', 'partial')
     ORDER BY po.expected_date ASC NULLS LAST, po.created_at DESC`
  );
}

export async function getById(id: number): Promise<PurchaseOrder | undefined> {
  const rows = await query<PurchaseOrder>("SELECT * FROM purchase_orders WHERE id = $1", [id]);
  return rows[0] ?? undefined;
}

export async function getItems(poId: number): Promise<POItemWithDetails[]> {
  return await query<POItemWithDetails>(
    `SELECT poi.*,
       COALESCE(ts.color_name, s.name) as item_name,
       COALESCE(ts.thread_brand, s.brand) as item_brand,
       CASE WHEN poi.thread_spool_id IS NOT NULL THEN 'thread' ELSE 'supply' END as item_type
     FROM purchase_order_items poi
     LEFT JOIN thread_spools ts ON ts.id = poi.thread_spool_id
     LEFT JOIN supplies s ON s.id = poi.supply_id
     WHERE poi.purchase_order_id = $1`,
    [poId]
  );
}

export async function create(data: {
  po_number: string;
  supplier: string;
  status?: POStatus;
  order_date?: string | null;
  expected_date?: string | null;
  notes?: string | null;
  created_by?: number | null;
}): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO purchase_orders (po_number, supplier, status, order_date, expected_date, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [data.po_number, data.supplier, data.status ?? "draft", data.order_date ?? null, data.expected_date ?? null, data.notes ?? null, data.created_by ?? null]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: {
  po_number: string;
  supplier: string;
  status: POStatus;
  order_date: string | null;
  expected_date: string | null;
  notes: string | null;
  total_cost: number;
}): Promise<void> {
  await execute(
    `UPDATE purchase_orders SET po_number=$1, supplier=$2, status=$3,
     order_date=$4, expected_date=$5, notes=$6, total_cost=$7,
     updated_at=datetime('now') WHERE id=$8`,
    [data.po_number, data.supplier, data.status, data.order_date, data.expected_date, data.notes, data.total_cost, id]
  );
}

export async function updateStatus(id: number, status: POStatus): Promise<void> {
  const extra = status === "received" ? ", received_date = datetime('now')" : "";
  await execute(
    `UPDATE purchase_orders SET status = $1${extra}, updated_at = datetime('now') WHERE id = $2`,
    [status, id]
  );
}

export async function addItem(poId: number, item: {
  thread_spool_id?: number | null;
  supply_id?: number | null;
  quantity_ordered: number;
  unit_cost?: number | null;
  notes?: string | null;
}): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO purchase_order_items (purchase_order_id, thread_spool_id, supply_id, quantity_ordered, unit_cost, notes)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [poId, item.thread_spool_id ?? null, item.supply_id ?? null, item.quantity_ordered, item.unit_cost ?? null, item.notes ?? null]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function updateItemReceived(itemId: number, quantityReceived: number): Promise<void> {
  await execute(
    "UPDATE purchase_order_items SET quantity_received = $1 WHERE id = $2",
    [quantityReceived, itemId]
  );
}

export async function deleteItem(itemId: number): Promise<void> {
  await execute("DELETE FROM purchase_order_items WHERE id = $1", [itemId]);
}

export async function remove(id: number): Promise<void> {
  await execute("DELETE FROM purchase_order_items WHERE purchase_order_id = $1", [id]);
  await execute("DELETE FROM purchase_orders WHERE id = $1", [id]);
}

/** Generate a PO from all low-stock thread spools */
export async function generateReorderList(): Promise<{ thread_spool_id: number; color_name: string; thread_brand: string; color_code: string; quantity_on_hand: number; minimum_stock: number; suggested_quantity: number; cost_per_spool: number | null; supplier: string | null }[]> {
  return await query(
    `SELECT id as thread_spool_id, color_name, thread_brand, color_code,
       quantity_on_hand, minimum_stock,
       MAX(minimum_stock * 2 - quantity_on_hand, minimum_stock) as suggested_quantity,
       cost_per_spool, supplier
     FROM thread_spools
     WHERE deleted_at IS NULL AND quantity_on_hand <= minimum_stock
       AND id NOT IN (
         SELECT poi.thread_spool_id FROM purchase_order_items poi
         JOIN purchase_orders po ON po.id = poi.purchase_order_id
         WHERE po.status IN ('draft', 'ordered', 'partial')
           AND poi.thread_spool_id IS NOT NULL
       )
     ORDER BY (quantity_on_hand * 1.0 / CASE WHEN minimum_stock = 0 THEN 1 ELSE minimum_stock END) ASC`
  );
}

export async function countActive(): Promise<number> {
  const [row] = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM purchase_orders WHERE status IN ('ordered', 'partial')"
  );
  return row.count;
}