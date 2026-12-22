import { query } from "../database";

export interface ShopCounts {
  customers: number;
  orders: number;
  designs: number;
}

/** One read of the reopened shop. Include all order statuses, but not Trash. */
export async function getShopCounts(): Promise<ShopCounts> {
  const [counts] = await query<ShopCounts>(`SELECT
    (SELECT COUNT(*) FROM customers WHERE deleted_at IS NULL) AS customers,
    (SELECT COUNT(*) FROM orders WHERE deleted_at IS NULL) AS orders,
    (SELECT COUNT(*) FROM designs WHERE deleted_at IS NULL) AS designs`);
  return counts;
}

export interface DashboardStats {
  totalCustomers: number;
  totalDesigns: number;
  activeOrders: number;
  overdueOrders: number;
  outstandingInvoices: number;
}

export async function getStats(): Promise<DashboardStats> {
  const [customers] = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM customers WHERE deleted_at IS NULL"
  );
  const [designs] = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM designs WHERE deleted_at IS NULL"
  );
  const [active] = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM orders WHERE deleted_at IS NULL AND status IN ('approved','in_production')"
  );
  const [overdue] = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM orders WHERE deleted_at IS NULL AND due_date < date('now') AND status NOT IN ('completed','delivered','cancelled')"
  );
  const [outstanding] = await query<{ total: number }>(
    "SELECT COALESCE(SUM(total), 0) as total FROM invoices WHERE deleted_at IS NULL AND status IN ('sent', 'overdue')"
  );

  return {
    totalCustomers: customers?.count || 0,
    totalDesigns: designs?.count || 0,
    activeOrders: active?.count || 0,
    overdueOrders: overdue?.count || 0,
    outstandingInvoices: outstanding?.total || 0,
  };
}

export interface InventoryAlert {
  id: number;
  color_name: string;
  thread_brand: string;
  color_code: string;
  hex_color: string | null;
  quantity_on_hand: number;
  minimum_stock: number;
}

export interface InventorySnapshot {
  lowStockCount: number;
  outOfStockCount: number;
  totalValue: number;
  lowStockItems: InventoryAlert[];
  supplyLowStockCount: number;
}

export async function getInventorySnapshot(): Promise<InventorySnapshot> {
  const [low] = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM thread_spools WHERE deleted_at IS NULL AND quantity_on_hand <= minimum_stock AND quantity_on_hand > 0"
  );
  const [oos] = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM thread_spools WHERE deleted_at IS NULL AND quantity_on_hand <= 0"
  );
  const [val] = await query<{ total: number | null }>(
    "SELECT SUM(quantity_on_hand * COALESCE(cost_per_spool, 0)) as total FROM thread_spools WHERE deleted_at IS NULL"
  );
  const lowItems = await query<InventoryAlert>(
    `SELECT id, color_name, thread_brand, color_code, hex_color, quantity_on_hand, minimum_stock
     FROM thread_spools
     WHERE deleted_at IS NULL AND quantity_on_hand <= minimum_stock
     ORDER BY quantity_on_hand ASC
     LIMIT 8`
  );
  const [supplyLow] = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM supplies WHERE deleted_at IS NULL AND quantity_on_hand <= minimum_stock"
  );

  return {
    lowStockCount: low?.count || 0,
    outOfStockCount: oos?.count || 0,
    totalValue: val?.total || 0,
    lowStockItems: lowItems,
    supplyLowStockCount: supplyLow?.count || 0,
  };
}
