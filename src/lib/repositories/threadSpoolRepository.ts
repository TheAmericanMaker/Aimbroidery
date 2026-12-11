import { query, execute } from "../database";

// Types
export interface Spool {
  id: number;
  thread_brand: string;
  color_code: string;
  color_name: string;
  hex_color: string | null;
  quantity_on_hand: number;
  minimum_stock: number;
  spool_size: string | null;
  cost_per_spool: number | null;
  supplier: string | null;
  notes: string | null;
  pantone_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface SpoolData {
  thread_brand: string;
  color_code: string;
  color_name: string;
  hex_color: string | null;
  quantity_on_hand: number;
  minimum_stock: number;
  spool_size: string | null;
  cost_per_spool: number | null;
  supplier: string | null;
  notes: string | null;
  pantone_code: string | null;
}

export async function getAll(): Promise<Spool[]> {
  return await query<Spool>(
    "SELECT * FROM thread_spools WHERE deleted_at IS NULL ORDER BY thread_brand, color_name"
  );
}

export async function getUsageMap(): Promise<Record<number, number>> {
  const rows = await query<{ id: number; active_orders: number }>(
    `SELECT ts.id, COUNT(DISTINCT o.id) as active_orders
     FROM thread_spools ts
     JOIN thread_colors tc ON tc.color_code = ts.color_code AND tc.thread_brand = ts.thread_brand
     JOIN thread_profiles tp ON tp.id = tc.thread_profile_id
     JOIN order_line_items oli ON oli.thread_profile_id = tp.id
     JOIN orders o ON o.id = oli.order_id AND o.status IN ('approved', 'in_production')
     GROUP BY ts.id`
  );
  const map: Record<number, number> = {};
  for (const row of rows) map[row.id] = row.active_orders;
  return map;
}

export async function create(data: SpoolData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO thread_spools (thread_brand, color_code, color_name, hex_color, quantity_on_hand, minimum_stock, spool_size, cost_per_spool, supplier, notes, pantone_code)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [data.thread_brand, data.color_code, data.color_name, data.hex_color, data.quantity_on_hand, data.minimum_stock, data.spool_size, data.cost_per_spool, data.supplier, data.notes, data.pantone_code]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: Partial<SpoolData>): Promise<void> {
  const fields: string[] = [];
  const params: unknown[] = [];
  let idx = 1;
  const fieldMap: Record<string, keyof SpoolData> = {
    thread_brand: "thread_brand", color_code: "color_code", color_name: "color_name",
    hex_color: "hex_color", quantity_on_hand: "quantity_on_hand", minimum_stock: "minimum_stock",
    spool_size: "spool_size", cost_per_spool: "cost_per_spool", supplier: "supplier",
    notes: "notes", pantone_code: "pantone_code",
  };
  for (const [col, key] of Object.entries(fieldMap)) {
    if (key in data) {
      fields.push(`${col}=$${idx++}`);
      params.push(data[key] as unknown);
    }
  }
  if (fields.length === 0) return;
  fields.push(`updated_at=datetime('now')`);
  params.push(id);
  await execute(`UPDATE thread_spools SET ${fields.join(", ")} WHERE id=$${idx}`, params);
}

export async function remove(id: number): Promise<void> {
  await execute(
    "UPDATE thread_spools SET deleted_at = datetime('now') WHERE id = $1",
    [id]
  );
}

export async function restore(id: number): Promise<void> {
  await execute("UPDATE thread_spools SET deleted_at = NULL WHERE id = $1", [id]);
}

export async function permanentlyDelete(id: number): Promise<void> {
  await execute("DELETE FROM thread_spools WHERE id = $1", [id]);
}

export async function getAllForExport(): Promise<Record<string, unknown>[]> {
  return await query<Record<string, unknown>>(
    "SELECT thread_brand, color_code, color_name, hex_color, pantone_code, quantity_on_hand, minimum_stock, spool_size, cost_per_spool, supplier, notes FROM thread_spools WHERE deleted_at IS NULL ORDER BY thread_brand, color_code"
  );
}
