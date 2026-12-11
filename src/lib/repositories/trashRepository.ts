import { query, execute } from "../database";

export type TrashEntityType = "order" | "customer" | "design" | "invoice" | "thread_spool" | "supply";

export interface TrashItem {
  id: number;
  entity_type: TrashEntityType;
  label: string;
  secondary: string | null;
  deleted_at: string;
}

/** List all soft-deleted records across entity types */
export async function listAll(): Promise<TrashItem[]> {
  const orders = await query<TrashItem>(
    `SELECT id, 'order' as entity_type, order_number as label, status as secondary, deleted_at
     FROM orders WHERE deleted_at IS NOT NULL`
  );
  const customers = await query<TrashItem>(
    `SELECT id, 'customer' as entity_type, name as label, company as secondary, deleted_at
     FROM customers WHERE deleted_at IS NOT NULL`
  );
  const designs = await query<TrashItem>(
    `SELECT id, 'design' as entity_type, name as label, status as secondary, deleted_at
     FROM designs WHERE deleted_at IS NOT NULL`
  );
  const invoices = await query<TrashItem>(
    `SELECT id, 'invoice' as entity_type, invoice_number as label, status as secondary, deleted_at
     FROM invoices WHERE deleted_at IS NOT NULL`
  );
  const spools = await query<TrashItem>(
    `SELECT id, 'thread_spool' as entity_type, color_name as label, thread_brand as secondary, deleted_at
     FROM thread_spools WHERE deleted_at IS NOT NULL`
  );

  const supplies = await query<TrashItem>(
    `SELECT id, 'supply' as entity_type, name as label, category as secondary, deleted_at
     FROM supplies WHERE deleted_at IS NOT NULL`
  );

  const all = [...orders, ...customers, ...designs, ...invoices, ...spools, ...supplies];
  // Sort newest deletions first
  all.sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
  return all;
}

/** Count all items in trash */
export async function countAll(): Promise<number> {
  const tables = ["orders", "customers", "designs", "invoices", "thread_spools", "supplies"];
  let total = 0;
  for (const table of tables) {
    const [row] = await query<{ count: number }>(
      `SELECT COUNT(*) as count FROM ${table} WHERE deleted_at IS NOT NULL`
    );
    total += row.count;
  }
  return total;
}

/** Restore a single item */
export async function restoreItem(entityType: TrashEntityType, id: number): Promise<void> {
  const table = entityTypeToTable(entityType);
  await execute(`UPDATE ${table} SET deleted_at = NULL WHERE id = $1`, [id]);
}

/** Permanently delete a single item */
export async function permanentlyDeleteItem(entityType: TrashEntityType, id: number): Promise<void> {
  switch (entityType) {
    case "order": {
      await execute("DELETE FROM order_line_items WHERE order_id = $1", [id]);
      await execute("DELETE FROM orders WHERE id = $1", [id]);
      break;
    }
    case "customer": {
      await execute("DELETE FROM customers WHERE id = $1", [id]);
      break;
    }
    case "design": {
      const versions = await query<{ id: number }>(
        "SELECT id FROM design_versions WHERE design_id = $1", [id]
      );
      for (const v of versions) {
        await execute("DELETE FROM thread_colors WHERE thread_profile_id IN (SELECT id FROM thread_profiles WHERE design_version_id = $1)", [v.id]);
        await execute("DELETE FROM thread_profiles WHERE design_version_id = $1", [v.id]);
        await execute("DELETE FROM design_files WHERE design_version_id = $1", [v.id]);
        await execute("DELETE FROM design_approvals WHERE design_version_id = $1", [v.id]);
        await execute("DELETE FROM sew_outs WHERE design_version_id = $1", [v.id]);
      }
      await execute("DELETE FROM design_versions WHERE design_id = $1", [id]);
      await execute("DELETE FROM designs WHERE id = $1", [id]);
      break;
    }
    case "invoice": {
      await execute("DELETE FROM invoice_line_items WHERE invoice_id = $1", [id]);
      await execute("DELETE FROM invoices WHERE id = $1", [id]);
      break;
    }
    case "thread_spool": {
      await execute("DELETE FROM thread_spools WHERE id = $1", [id]);
      break;
    }
    case "supply": {
      await execute("DELETE FROM supplies WHERE id = $1", [id]);
      break;
    }
  }
}

/** Empty the entire trash — permanently delete everything */
export async function emptyAll(): Promise<void> {
  const items = await listAll();
  for (const item of items) {
    await permanentlyDeleteItem(item.entity_type, item.id);
  }
}

/** Purge items deleted more than N days ago */
export async function purgeOlderThan(days: number): Promise<number> {
  const items = await listAll();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffStr = cutoff.toISOString();

  let purged = 0;
  for (const item of items) {
    if (item.deleted_at < cutoffStr) {
      await permanentlyDeleteItem(item.entity_type, item.id);
      purged++;
    }
  }
  return purged;
}

function entityTypeToTable(entityType: TrashEntityType): string {
  switch (entityType) {
    case "order": return "orders";
    case "customer": return "customers";
    case "design": return "designs";
    case "invoice": return "invoices";
    case "thread_spool": return "thread_spools";
    case "supply": return "supplies";
  }
}
