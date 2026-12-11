import type { SkillDefinition } from "./types";
import { purchaseOrderRepo } from "../../repositories";

const generateReorderList: SkillDefinition = {
  name: "generate_reorder_list",
  description:
    "Generate a list of thread spools that need restocking (below minimum stock and not already on an active PO). Shows suggested quantities, supplier, and cost for each item.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Optional: 'list' (default) to show what needs restocking",
      },
    },
  },
  requiresDbAccess: true,
  requiredPermission: "manage_inventory",

  async execute() {
    const items = await purchaseOrderRepo.generateReorderList();

    if (items.length === 0) {
      return "No items need restocking. All thread spools are at or above minimum stock levels, or already on active purchase orders.";
    }

    const lines = [`Reorder List — ${items.length} thread(s) need restocking:`];
    let totalCost = 0;

    for (const item of items) {
      const cost = item.cost_per_spool
        ? item.cost_per_spool * item.suggested_quantity
        : 0;
      totalCost += cost;
      lines.push(
        `  - ${item.thread_brand} ${item.color_code} ${item.color_name}: ${item.quantity_on_hand} on hand (min ${item.minimum_stock}), suggest ordering ${item.suggested_quantity}${item.supplier ? ` from ${item.supplier}` : ""}${cost > 0 ? ` ($${cost.toFixed(2)})` : ""}`
      );
    }

    if (totalCost > 0) {
      lines.push(`\nEstimated total: $${totalCost.toFixed(2)}`);
    }

    // Group by supplier for helpful context
    const suppliers = new Map<string, number>();
    for (const item of items) {
      const sup = item.supplier || "Unknown";
      suppliers.set(sup, (suppliers.get(sup) || 0) + 1);
    }
    if (suppliers.size > 1) {
      lines.push(
        `\nBy supplier: ${[...suppliers.entries()].map(([s, c]) => `${s} (${c})`).join(", ")}`
      );
    }

    lines.push(
      `\nTo create purchase orders for these items, use create_purchase_order with the color codes and supplier name.`
    );

    return lines.join("\n");
  },
};

export default generateReorderList;
