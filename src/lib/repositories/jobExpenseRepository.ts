import { query, execute } from "../database";

export interface JobExpense {
  id: number;
  order_id: number;
  description: string;
  category: string;
  quantity: number;
  unit_cost: number;
  total_cost: number;
  supplier: string | null;
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface JobExpenseCreateData {
  order_id: number;
  description: string;
  category: string;
  quantity: number;
  unit_cost: number;
  total_cost: number;
  supplier: string | null;
  notes: string | null;
  created_by?: number | null;
}

export async function getByOrderId(orderId: number): Promise<JobExpense[]> {
  return await query<JobExpense>(
    "SELECT * FROM job_expenses WHERE order_id = $1 ORDER BY created_at ASC",
    [orderId]
  );
}

export async function create(data: JobExpenseCreateData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO job_expenses (order_id, description, category, quantity, unit_cost, total_cost, supplier, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [data.order_id, data.description, data.category, data.quantity, data.unit_cost, data.total_cost, data.supplier, data.notes, data.created_by ?? null]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: JobExpenseCreateData): Promise<void> {
  await execute(
    `UPDATE job_expenses SET description=$1, category=$2, quantity=$3, unit_cost=$4, total_cost=$5, supplier=$6, notes=$7 WHERE id=$8`,
    [data.description, data.category, data.quantity, data.unit_cost, data.total_cost, data.supplier, data.notes, id]
  );
}

export async function remove(id: number): Promise<void> {
  await execute("DELETE FROM job_expenses WHERE id = $1", [id]);
}

export async function removeByOrderId(orderId: number): Promise<void> {
  await execute("DELETE FROM job_expenses WHERE order_id = $1", [orderId]);
}

export async function getTotalByOrderId(orderId: number): Promise<number> {
  const rows = await query<{ total: number }>(
    "SELECT COALESCE(SUM(total_cost), 0) as total FROM job_expenses WHERE order_id = $1",
    [orderId]
  );
  return rows[0]?.total ?? 0;
}