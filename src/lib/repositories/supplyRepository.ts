import { query, execute } from "../database";

export type SupplyCategory = "stabilizer" | "bobbin" | "needle" | "applique_material" | "blank_garment" | "other";

export interface Supply {
  id: number;
  category: SupplyCategory;
  name: string;
  brand: string | null;
  sku: string | null;
  variant: string | null;
  quantity_on_hand: number;
  minimum_stock: number;
  unit: string;
  cost_per_unit: number | null;
  supplier: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupplyData {
  category: SupplyCategory;
  name: string;
  brand: string | null;
  sku: string | null;
  variant: string | null;
  quantity_on_hand: number;
  minimum_stock: number;
  unit: string;
  cost_per_unit: number | null;
  supplier: string | null;
  notes: string | null;
}

export const categoryLabels: Record<SupplyCategory, string> = {
  stabilizer: "Stabilizer/Backing",
  bobbin: "Bobbin Thread",
  needle: "Needles",
  applique_material: "Appliqué Material",
  blank_garment: "Blank Garments",
  other: "Other Supplies",
};

export const unitOptions = ["each", "yard", "meter", "roll", "sheet", "pack", "box", "spool", "cone"];

export async function getAll(): Promise<Supply[]> {
  return await query<Supply>(
    "SELECT * FROM supplies WHERE deleted_at IS NULL ORDER BY category, name"
  );
}

export async function getByCategory(category: SupplyCategory): Promise<Supply[]> {
  return await query<Supply>(
    "SELECT * FROM supplies WHERE deleted_at IS NULL AND category = $1 ORDER BY name",
    [category]
  );
}

export async function getById(id: number): Promise<Supply | undefined> {
  const rows = await query<Supply>("SELECT * FROM supplies WHERE id = $1", [id]);
  return rows[0] ?? undefined;
}

export async function create(data: SupplyData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO supplies (category, name, brand, sku, variant, quantity_on_hand, minimum_stock, unit, cost_per_unit, supplier, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [data.category, data.name, data.brand, data.sku, data.variant, data.quantity_on_hand, data.minimum_stock, data.unit, data.cost_per_unit, data.supplier, data.notes]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: SupplyData): Promise<void> {
  await execute(
    `UPDATE supplies SET category=$1, name=$2, brand=$3, sku=$4, variant=$5,
     quantity_on_hand=$6, minimum_stock=$7, unit=$8, cost_per_unit=$9,
     supplier=$10, notes=$11, updated_at=datetime('now') WHERE id=$12`,
    [data.category, data.name, data.brand, data.sku, data.variant, data.quantity_on_hand, data.minimum_stock, data.unit, data.cost_per_unit, data.supplier, data.notes, id]
  );
}

export async function remove(id: number): Promise<void> {
  await execute("UPDATE supplies SET deleted_at = datetime('now') WHERE id = $1", [id]);
}

export async function restore(id: number): Promise<void> {
  await execute("UPDATE supplies SET deleted_at = NULL WHERE id = $1", [id]);
}

export async function permanentlyDelete(id: number): Promise<void> {
  await execute("DELETE FROM supplies WHERE id = $1", [id]);
}

export async function getLowStock(): Promise<Supply[]> {
  return await query<Supply>(
    "SELECT * FROM supplies WHERE deleted_at IS NULL AND quantity_on_hand <= minimum_stock ORDER BY category, name"
  );
}

export async function getInventoryValue(): Promise<number> {
  const [row] = await query<{ total: number | null }>(
    "SELECT SUM(quantity_on_hand * COALESCE(cost_per_unit, 0)) as total FROM supplies WHERE deleted_at IS NULL"
  );
  return row?.total ?? 0;
}

export async function getAllForExport(): Promise<Record<string, unknown>[]> {
  return await query<Record<string, unknown>>(
    "SELECT category, name, brand, sku, variant, quantity_on_hand, minimum_stock, unit, cost_per_unit, supplier, notes FROM supplies WHERE deleted_at IS NULL ORDER BY category, name"
  );
}