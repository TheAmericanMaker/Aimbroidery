import { query, execute } from "../database";
import { syncOrder } from "../portalSync";

// Types
export interface Order {
  id: number;
  order_number: string;
  customer_id: number;
  status: string;
  order_date: string;
  due_date: string | null;
  garment_type: string | null;
  garment_color: string | null;
  garment_brand_style: string | null;
  garment_source: string | null;
  garment_supplier: string | null;
  garment_cost: number | null;
  quantity: number;
  price_per_unit: number | null;
  total_price: number | null;
  rush: number;
  notes: string | null;
  machine_assignment: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrderWithCustomer extends Order {
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
}

export interface OrderListItem {
  id: number;
  order_number: string;
  customer_name: string;
  customer_id: number;
  status: string;
  order_date: string;
  due_date: string | null;
  garment_type: string | null;
  quantity: number;
  total_price: number | null;
  rush: number;
}

export interface OrderLineItem {
  id: number;
  order_id: number;
  design_id: number | null;
  design_version_id: number | null;
  design_file_id: number | null;
  thread_profile_id: number | null;
  placement: string | null;
  quantity: number;
  unit_price: number | null;
  notes: string | null;
  decoration_type: string | null;
  applique_type: string | null;
  applique_material: string | null;
  description: string | null;
}

export interface RecentOrder {
  id: number;
  order_number: string;
  customer_name: string;
  status: string;
  due_date: string | null;
  garment_type: string | null;
}

export interface OrderLineItemWithDetails extends OrderLineItem {
  design_name: string | null;
  version_label: string | null;
  file_name: string | null;
  profile_name: string | null;
}

export interface OrderCreateData {
  order_number: string;
  customer_id: number;
  status: string;
  order_date: string;
  due_date: string | null;
  garment_type: string | null;
  garment_color: string | null;
  garment_brand_style: string | null;
  garment_source: string | null;
  garment_supplier: string | null;
  garment_cost: number | null;
  quantity: number;
  price_per_unit: number | null;
  total_price: number | null;
  rush: number;
  notes: string | null;
  machine_assignment: string | null;
  created_by?: number | null;
}

export interface OrderUpdateData extends OrderCreateData {}

export interface LineItemCreateData {
  order_id: number;
  design_id: number | null;
  design_version_id: number | null;
  design_file_id: number | null;
  thread_profile_id: number | null;
  placement: string | null;
  quantity: number;
  unit_price: number | null;
  notes: string | null;
  decoration_type: string | null;
  applique_type: string | null;
  applique_material: string | null;
  description?: string | null;
}

export interface LineItemUpdateData extends LineItemCreateData {}

// --- Order queries ---

export async function getAll(): Promise<OrderListItem[]> {
  return await query<OrderListItem>(
    `SELECT o.*, c.name as customer_name
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     WHERE o.deleted_at IS NULL
     ORDER BY o.created_at DESC`
  );
}

export async function getById(id: number): Promise<Order | undefined> {
  const rows = await query<Order>(
    `SELECT * FROM orders WHERE id = $1`,
    [id]
  );
  return rows[0] ?? undefined;
}

export async function getWithCustomer(id: number): Promise<OrderWithCustomer | undefined> {
  const rows = await query<OrderWithCustomer>(
    `SELECT o.*, c.name as customer_name, c.email as customer_email, c.phone as customer_phone
     FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = $1`,
    [id]
  );
  return rows[0] ?? undefined;
}

export async function getByCustomerId(customerId: number): Promise<Pick<Order, "id" | "order_number" | "status" | "due_date" | "garment_type" | "total_price">[]> {
  return await query(
    `SELECT id, order_number, status, due_date, garment_type, total_price
     FROM orders WHERE deleted_at IS NULL AND customer_id = $1 ORDER BY created_at DESC`,
    [customerId]
  );
}

export async function getRecent(limit: number): Promise<RecentOrder[]> {
  return await query<RecentOrder>(
    `SELECT o.id, o.order_number, c.name as customer_name, o.status, o.due_date, o.garment_type
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     WHERE o.deleted_at IS NULL
     ORDER BY o.created_at DESC
     LIMIT $1`,
    [limit]
  );
}

export async function getForProduction(): Promise<{
  id: number;
  order_number: string;
  customer_name: string;
  status: string;
  due_date: string | null;
  garment_type: string | null;
  garment_color: string | null;
  quantity: number;
  rush: number;
  machine_assignment: string | null;
}[]> {
  return await query(
    `SELECT o.id, o.order_number, c.name as customer_name, o.status,
            o.due_date, o.garment_type, o.garment_color, o.quantity,
            o.rush, o.machine_assignment
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     WHERE o.deleted_at IS NULL AND o.status IN ('approved','in_production','completed','delivered')
     ORDER BY o.rush DESC, o.due_date ASC NULLS LAST, o.created_at ASC`
  );
}

export async function getForInvoiceDropdown(): Promise<{
  id: number;
  order_number: string;
  customer_id: number;
  customer_name: string;
  total_price: number | null;
}[]> {
  return await query(
    `SELECT o.id, o.order_number, o.customer_id, c.name as customer_name, o.total_price
     FROM orders o JOIN customers c ON c.id = o.customer_id
     WHERE o.deleted_at IS NULL AND o.status NOT IN ('cancelled')
     ORDER BY o.created_at DESC`
  );
}

export async function countActive(): Promise<number> {
  const rows = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM orders WHERE deleted_at IS NULL AND status IN ('approved','in_production')"
  );
  return rows[0]?.count ?? 0;
}

export async function countOverdue(): Promise<number> {
  const rows = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM orders WHERE deleted_at IS NULL AND due_date < date('now') AND status NOT IN ('completed','delivered','cancelled')"
  );
  return rows[0]?.count ?? 0;
}

export async function countForYear(yearPrefix: string): Promise<number> {
  const rows = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM orders WHERE deleted_at IS NULL AND order_number LIKE $1",
    [yearPrefix]
  );
  return rows[0]?.count ?? 0;
}

// --- Line item queries ---

export async function getLineItems(orderId: number): Promise<OrderLineItem[]> {
  return await query<OrderLineItem>(
    `SELECT * FROM order_line_items WHERE order_id = $1`,
    [orderId]
  );
}

export async function getLineItemsWithDetails(orderId: number): Promise<OrderLineItemWithDetails[]> {
  return await query<OrderLineItemWithDetails>(
    `SELECT li.*, d.name as design_name,
      dv.label as version_label, df.file_name, tp.name as profile_name
     FROM order_line_items li
     LEFT JOIN designs d ON d.id = li.design_id
     LEFT JOIN design_versions dv ON dv.id = li.design_version_id
     LEFT JOIN design_files df ON df.id = li.design_file_id
     LEFT JOIN thread_profiles tp ON tp.id = li.thread_profile_id
     WHERE li.order_id = $1`,
    [orderId]
  );
}

// --- Order mutations ---

export async function create(data: OrderCreateData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO orders (order_number, customer_id, status, order_date, due_date,
      garment_type, garment_color, garment_brand_style, garment_source, garment_supplier, garment_cost,
      quantity, price_per_unit, total_price, rush, notes, machine_assignment, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [
      data.order_number, data.customer_id, data.status, data.order_date,
      data.due_date, data.garment_type, data.garment_color,
      data.garment_brand_style, data.garment_source,
      data.garment_supplier, data.garment_cost,
      data.quantity, data.price_per_unit, data.total_price, data.rush, data.notes,
      data.machine_assignment, data.created_by ?? null,
    ]
  );
  // Fire-and-forget cloud portal sync
  syncOrder(result.lastInsertId).catch(() => {});
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: OrderUpdateData): Promise<void> {
  await execute(
    `UPDATE orders SET order_number=$1, customer_id=$2, status=$3, order_date=$4, due_date=$5,
      garment_type=$6, garment_color=$7, garment_brand_style=$8, garment_source=$9,
      garment_supplier=$10, garment_cost=$11, quantity=$12, price_per_unit=$13, total_price=$14,
      rush=$15, notes=$16, machine_assignment=$17, updated_at=datetime('now')
     WHERE id=$18`,
    [
      data.order_number, data.customer_id, data.status, data.order_date,
      data.due_date, data.garment_type, data.garment_color,
      data.garment_brand_style, data.garment_source,
      data.garment_supplier, data.garment_cost,
      data.quantity, data.price_per_unit, data.total_price, data.rush, data.notes,
      data.machine_assignment, id,
    ]
  );
  // Fire-and-forget cloud portal sync
  syncOrder(id).catch(() => {});
}

export async function updateStatus(id: number, status: string): Promise<void> {
  await execute(
    "UPDATE orders SET status = $1, updated_at = datetime('now') WHERE id = $2",
    [status, id]
  );
  // Fire-and-forget cloud portal sync
  syncOrder(id).catch(() => {});
}

export async function remove(id: number): Promise<void> {
  await execute("UPDATE orders SET deleted_at = datetime('now') WHERE id = $1", [id]);
}

export async function restore(id: number): Promise<void> {
  await execute("UPDATE orders SET deleted_at = NULL WHERE id = $1", [id]);
}

export async function permanentlyDelete(id: number): Promise<void> {
  await execute("DELETE FROM order_line_items WHERE order_id = $1", [id]);
  await execute("DELETE FROM orders WHERE id = $1", [id]);
}

// --- Line item mutations ---

export async function createLineItem(item: LineItemCreateData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO order_line_items (order_id, design_id, design_version_id, design_file_id,
     thread_profile_id, placement, quantity, unit_price, notes, decoration_type, applique_type, applique_material, description)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      item.order_id, item.design_id, item.design_version_id, item.design_file_id,
      item.thread_profile_id, item.placement, item.quantity, item.unit_price, item.notes,
      item.decoration_type, item.applique_type, item.applique_material, item.description ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function updateLineItem(id: number, item: LineItemUpdateData): Promise<void> {
  await execute(
    `UPDATE order_line_items SET order_id=$1, design_id=$2, design_version_id=$3, design_file_id=$4,
     thread_profile_id=$5, placement=$6, quantity=$7, unit_price=$8, notes=$9,
     decoration_type=$10, applique_type=$11, applique_material=$12, description=$13 WHERE id=$14`,
    [
      item.order_id, item.design_id, item.design_version_id, item.design_file_id,
      item.thread_profile_id, item.placement, item.quantity, item.unit_price, item.notes,
      item.decoration_type, item.applique_type, item.applique_material, item.description ?? null, id,
    ]
  );
}

export async function deleteLineItem(id: number): Promise<void> {
  await execute("DELETE FROM order_line_items WHERE id = $1", [id]);
}

export async function deleteLineItemsByOrderId(orderId: number): Promise<void> {
  await execute("DELETE FROM order_line_items WHERE order_id = $1", [orderId]);
}

export async function importOrder(
  orderNumber: string,
  customerId: number,
  status: string,
  orderDate: string,
  dueDate: string | null,
  garmentType: string | null,
  garmentColor: string | null,
  quantity: number,
  pricePerUnit: number | null,
  totalPrice: number | null,
  notes: string | null,
): Promise<void> {
  await execute(
    `INSERT OR IGNORE INTO orders (order_number, customer_id, status, order_date, due_date,
     garment_type, garment_color, quantity, price_per_unit, total_price, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [orderNumber, customerId, status, orderDate, dueDate, garmentType, garmentColor, quantity, pricePerUnit, totalPrice, notes]
  );
}

export async function getAllForExport(): Promise<Record<string, unknown>[]> {
  return await query<Record<string, unknown>>(
    `SELECT o.order_number, c.name as customer_name, o.status, o.order_date, o.due_date,
            o.garment_type, o.garment_color, o.quantity, o.price_per_unit, o.total_price, o.notes
     FROM orders o LEFT JOIN customers c ON o.customer_id = c.id WHERE o.deleted_at IS NULL ORDER BY o.order_date DESC`
  );
}

export async function search(term: string): Promise<{ id: number; order_number: string; notes: string; garment_type: string }[]> {
  return await query<{ id: number; order_number: string; notes: string; garment_type: string }>(
    `SELECT id, order_number, notes, garment_type FROM orders
     WHERE deleted_at IS NULL AND (order_number LIKE $1 OR notes LIKE $1 OR garment_type LIKE $1)
     ORDER BY order_number`,
    [`%${term}%`]
  );
}
