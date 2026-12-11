import { query, execute } from "../database";

// --- Types ---

export type TransactionType =
  | "production_use"
  | "manual_adjustment"
  | "received_shipment"
  | "waste_breakage"
  | "initial_stock"
  | "return"
  | "correction";

export interface InventoryTransaction {
  id: number;
  thread_spool_id: number | null;
  supply_id: number | null;
  transaction_type: TransactionType;
  quantity_change: number;
  quantity_after: number;
  reference_type: string | null;
  reference_id: number | null;
  stitch_count_basis: number | null;
  meters_consumed: number | null;
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface TransactionWithDetails extends InventoryTransaction {
  item_name: string;
  item_brand: string | null;
  item_color_code: string | null;
  hex_color: string | null;
  order_number: string | null;
}

export interface TransactionCreateData {
  thread_spool_id?: number | null;
  supply_id?: number | null;
  transaction_type: TransactionType;
  quantity_change: number;
  reference_type?: string | null;
  reference_id?: number | null;
  stitch_count_basis?: number | null;
  meters_consumed?: number | null;
  notes?: string | null;
  created_by?: number | null;
}

// --- Queries ---

/**
 * Log an inventory transaction and update the item's quantity_on_hand atomically.
 */
export async function logThreadTransaction(data: TransactionCreateData): Promise<void> {
  if (!data.thread_spool_id) throw new Error("thread_spool_id required for thread transactions");

  // Update quantity
  await execute(
    "UPDATE thread_spools SET quantity_on_hand = MAX(0, quantity_on_hand + $1), updated_at = datetime('now') WHERE id = $2",
    [data.quantity_change, data.thread_spool_id]
  );

  // Get the new quantity for the snapshot
  const [row] = await query<{ quantity_on_hand: number }>(
    "SELECT quantity_on_hand FROM thread_spools WHERE id = $1",
    [data.thread_spool_id]
  );

  await execute(
    `INSERT INTO inventory_transactions
      (thread_spool_id, supply_id, transaction_type, quantity_change, quantity_after,
       reference_type, reference_id, stitch_count_basis, meters_consumed, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      data.thread_spool_id,
      data.supply_id ?? null,
      data.transaction_type,
      data.quantity_change,
      row?.quantity_on_hand ?? 0,
      data.reference_type ?? null,
      data.reference_id ?? null,
      data.stitch_count_basis ?? null,
      data.meters_consumed ?? null,
      data.notes ?? null,
      data.created_by ?? null,
    ]
  );
}

/**
 * Log a supply transaction and update the supply's quantity_on_hand.
 */
export async function logSupplyTransaction(data: TransactionCreateData): Promise<void> {
  if (!data.supply_id) throw new Error("supply_id required for supply transactions");

  await execute(
    "UPDATE supplies SET quantity_on_hand = MAX(0, quantity_on_hand + $1), updated_at = datetime('now') WHERE id = $2",
    [data.quantity_change, data.supply_id]
  );

  const [row] = await query<{ quantity_on_hand: number }>(
    "SELECT quantity_on_hand FROM supplies WHERE id = $1",
    [data.supply_id]
  );

  await execute(
    `INSERT INTO inventory_transactions
      (thread_spool_id, supply_id, transaction_type, quantity_change, quantity_after,
       reference_type, reference_id, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      null,
      data.supply_id,
      data.transaction_type,
      data.quantity_change,
      row?.quantity_on_hand ?? 0,
      data.reference_type ?? null,
      data.reference_id ?? null,
      data.notes ?? null,
      data.created_by ?? null,
    ]
  );
}

/** Get transaction history for a specific thread spool */
export async function getForSpool(spoolId: number, limit: number = 50): Promise<TransactionWithDetails[]> {
  return await query<TransactionWithDetails>(
    `SELECT it.*,
       ts.color_name as item_name, ts.thread_brand as item_brand,
       ts.color_code as item_color_code, ts.hex_color,
       o.order_number
     FROM inventory_transactions it
     LEFT JOIN thread_spools ts ON ts.id = it.thread_spool_id
     LEFT JOIN orders o ON it.reference_type = 'order' AND o.id = it.reference_id
     WHERE it.thread_spool_id = $1
     ORDER BY it.created_at DESC
     LIMIT $2`,
    [spoolId, limit]
  );
}

/** Get transaction history for a specific supply */
export async function getForSupply(supplyId: number, limit: number = 50): Promise<InventoryTransaction[]> {
  return await query<InventoryTransaction>(
    `SELECT * FROM inventory_transactions WHERE supply_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [supplyId, limit]
  );
}

/** Get recent transactions across all items */
export async function getRecent(limit: number = 50): Promise<TransactionWithDetails[]> {
  return await query<TransactionWithDetails>(
    `SELECT it.*,
       COALESCE(ts.color_name, s.name) as item_name,
       COALESCE(ts.thread_brand, s.brand) as item_brand,
       ts.color_code as item_color_code,
       ts.hex_color,
       o.order_number
     FROM inventory_transactions it
     LEFT JOIN thread_spools ts ON ts.id = it.thread_spool_id
     LEFT JOIN supplies s ON s.id = it.supply_id
     LEFT JOIN orders o ON it.reference_type = 'order' AND o.id = it.reference_id
     ORDER BY it.created_at DESC
     LIMIT $1`,
    [limit]
  );
}

/** Get all transactions for a specific order */
export async function getForOrder(orderId: number): Promise<TransactionWithDetails[]> {
  return await query<TransactionWithDetails>(
    `SELECT it.*,
       ts.color_name as item_name, ts.thread_brand as item_brand,
       ts.color_code as item_color_code, ts.hex_color,
       o.order_number
     FROM inventory_transactions it
     LEFT JOIN thread_spools ts ON ts.id = it.thread_spool_id
     LEFT JOIN orders o ON it.reference_type = 'order' AND o.id = it.reference_id
     WHERE it.reference_type = 'order' AND it.reference_id = $1
     ORDER BY it.created_at DESC`,
    [orderId]
  );
}

/** Get total consumption in a date range, grouped by spool */
export async function getConsumptionSummary(
  startDate: string,
  endDate: string
): Promise<{ spool_id: number; color_name: string; thread_brand: string; total_consumed: number; total_meters: number }[]> {
  return await query(
    `SELECT it.thread_spool_id as spool_id,
       ts.color_name, ts.thread_brand,
       ABS(SUM(it.quantity_change)) as total_consumed,
       COALESCE(SUM(it.meters_consumed), 0) as total_meters
     FROM inventory_transactions it
     JOIN thread_spools ts ON ts.id = it.thread_spool_id
     WHERE it.transaction_type = 'production_use'
       AND it.created_at >= $1 AND it.created_at <= $2
     GROUP BY it.thread_spool_id
     ORDER BY total_consumed DESC`,
    [startDate, endDate]
  );
}
