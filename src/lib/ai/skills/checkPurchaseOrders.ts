import type { SkillDefinition } from "./types";
import { purchaseOrderRepo } from "../../repositories";

const checkPurchaseOrders: SkillDefinition = {
  name: "check_purchase_orders",
  description:
    "Check purchase orders (POs). Use 'active' or 'open' for in-progress POs, 'all'/'list' to see all, or search by PO number or supplier name. Returns PO details including items, status, and receiving progress.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Optional: 'active'/'open' for in-progress POs, 'all'/'list' for all POs, or a PO number/supplier name to search",
      },
    },
  },
  requiresDbAccess: true,

  async execute(params) {
    const query = String(params.query ?? "active").trim().toLowerCase();

    // Active / open POs
    if (["active", "open", "pending", "in progress", "in-progress"].includes(query)) {
      const active = await purchaseOrderRepo.getActive();
      if (active.length === 0) return "No active purchase orders (draft, ordered, or partially received).";
      return formatPOList("Active Purchase Orders", active);
    }

    // All / list / recent
    if (["all", "list", "recent", "latest", "purchase orders", "pos"].includes(query)) {
      const all = await purchaseOrderRepo.getAll();
      if (all.length === 0) return "No purchase orders found in the system.";
      return formatPOList("Purchase Orders", all.slice(0, 15), all.length);
    }

    // Try numeric ID
    const id = parseInt(query, 10);
    if (!isNaN(id) && String(id) === query) {
      const po = await purchaseOrderRepo.getById(id);
      if (!po) return `No purchase order found with ID ${id}.`;
      return await formatPODetail(po);
    }

    // Search by PO number or supplier
    const all = await purchaseOrderRepo.getAll();
    const matches = all.filter(
      (po) =>
        po.po_number.toLowerCase().includes(query) ||
        po.supplier.toLowerCase().includes(query)
    );

    if (matches.length === 0) return `No purchase orders matching "${query}".`;
    if (matches.length === 1) {
      const full = await purchaseOrderRepo.getById(matches[0].id);
      if (full) return await formatPODetail(full);
    }

    return formatPOList(`Purchase orders matching "${query}"`, matches);
  },
};

function formatPOList(title: string, pos: any[], totalCount?: number): string {
  const lines = [`${title} (${totalCount ?? pos.length}):`];
  for (const po of pos) {
    const received = po.items_received ?? 0;
    const total = po.item_count ?? 0;
    const progress = total > 0 ? ` [${received}/${total} received]` : "";
    lines.push(
      `- ${po.po_number} (ID: ${po.id}): ${po.supplier} — ${po.status}${progress}${po.expected_date ? `, expected ${po.expected_date}` : ""}${po.total_cost ? `, $${Number(po.total_cost).toFixed(2)}` : ""}`
    );
  }
  if (totalCount && totalCount > pos.length) {
    lines.push(`... and ${totalCount - pos.length} more`);
  }
  return lines.join("\n");
}

async function formatPODetail(po: any): Promise<string> {
  const lines = [`Purchase Order ${po.po_number} (ID: ${po.id})`];
  lines.push(`Supplier: ${po.supplier}`);
  lines.push(`Status: ${po.status}`);
  if (po.order_date) lines.push(`Order Date: ${po.order_date}`);
  if (po.expected_date) lines.push(`Expected: ${po.expected_date}`);
  if (po.received_date) lines.push(`Received: ${po.received_date}`);
  if (po.total_cost) lines.push(`Total Cost: $${Number(po.total_cost).toFixed(2)}`);
  if (po.notes) lines.push(`Notes: ${po.notes}`);

  const items = await purchaseOrderRepo.getItems(po.id);
  if (items.length > 0) {
    lines.push(`\nItems (${items.length}):`);
    for (const item of items) {
      const name = item.item_brand
        ? `${item.item_brand} ${item.item_name}`
        : item.item_name;
      const received =
        item.quantity_received >= item.quantity_ordered
          ? " [RECEIVED]"
          : item.quantity_received > 0
            ? ` [${item.quantity_received}/${item.quantity_ordered} received]`
            : "";
      lines.push(
        `  - ${name}: qty ${item.quantity_ordered}${item.unit_cost ? ` @ $${Number(item.unit_cost).toFixed(2)}` : ""}${received}`
      );
    }
  }

  return lines.join("\n");
}

export default checkPurchaseOrders;
