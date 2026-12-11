import { query, execute } from "../database";

// Types
export interface Customer {
  id: number;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface CustomerWithCounts extends Customer {
  order_count: number;
  design_count: number;
}

export interface CustomerOption {
  id: number;
  name: string;
  company: string | null;
}

export interface CustomerData {
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
}

export async function getAll(): Promise<CustomerWithCounts[]> {
  return await query<CustomerWithCounts>(
    `SELECT c.*, (SELECT COUNT(*) FROM orders WHERE customer_id = c.id AND deleted_at IS NULL) as order_count, (SELECT COUNT(*) FROM designs WHERE customer_id = c.id AND deleted_at IS NULL) as design_count FROM customers c WHERE c.deleted_at IS NULL ORDER BY c.name ASC`
  );
}

export async function getById(id: number): Promise<Customer | undefined> {
  const rows = await query<Customer>(
    `SELECT * FROM customers WHERE id = $1`,
    [id]
  );
  return rows[0] ?? undefined;
}

export async function getOptions(): Promise<CustomerOption[]> {
  return await query<CustomerOption>(
    `SELECT id, name, company FROM customers WHERE deleted_at IS NULL ORDER BY name`
  );
}

export async function create(data: CustomerData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO customers (name, company, email, phone, address, notes) VALUES ($1,$2,$3,$4,$5,$6)`,
    [data.name, data.company, data.email, data.phone, data.address, data.notes]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: CustomerData): Promise<void> {
  await execute(
    `UPDATE customers SET name=$1, company=$2, email=$3, phone=$4, address=$5, notes=$6, updated_at=datetime('now') WHERE id=$7`,
    [data.name, data.company, data.email, data.phone, data.address, data.notes, id]
  );
}

export async function remove(id: number): Promise<void> {
  await execute(
    "UPDATE customers SET deleted_at = datetime('now') WHERE id = $1",
    [id]
  );
}

export async function restore(id: number): Promise<void> {
  await execute("UPDATE customers SET deleted_at = NULL WHERE id = $1", [id]);
}

export async function permanentlyDelete(id: number): Promise<void> {
  await execute("DELETE FROM customers WHERE id = $1", [id]);
}

export async function count(): Promise<number> {
  const rows = await query<{ count: number }>(
    `SELECT COUNT(*) as count FROM customers WHERE deleted_at IS NULL`
  );
  return rows[0]?.count ?? 0;
}

export async function findByName(name: string): Promise<{ id: number } | undefined> {
  const rows = await query<{ id: number }>(
    "SELECT id FROM customers WHERE name = $1 LIMIT 1",
    [name]
  );
  return rows[0] ?? undefined;
}

export async function getAllForExport(): Promise<Record<string, unknown>[]> {
  return await query<Record<string, unknown>>(
    "SELECT name, company, email, phone, address, notes, created_at FROM customers WHERE deleted_at IS NULL ORDER BY name"
  );
}

export async function getQbSyncStatus(id: number): Promise<{ qb_sync_status: string; qb_id: string | null; qb_synced_at: string | null } | undefined> {
  const rows = await query<{ qb_sync_status: string; qb_id: string | null; qb_synced_at: string | null }>(
    "SELECT qb_sync_status, qb_id, qb_synced_at FROM customers WHERE id = $1",
    [id]
  );
  return rows[0] ?? undefined;
}

export async function updateQbSync(id: number, qbSyncStatus: string, qbId: string | null, qbSyncedAt: string | null): Promise<void> {
  await execute(
    "UPDATE customers SET qb_sync_status = $1, qb_id = $2, qb_synced_at = $3, updated_at = datetime('now') WHERE id = $4",
    [qbSyncStatus, qbId, qbSyncedAt, id]
  );
}

export async function search(term: string): Promise<{ id: number; name: string; company: string; email: string }[]> {
  return await query<{ id: number; name: string; company: string; email: string }>(
    `SELECT id, name, company, email FROM customers
     WHERE deleted_at IS NULL AND (name LIKE $1 OR company LIKE $1 OR email LIKE $1)
     LIMIT 5`,
    [`%${term}%`]
  );
}