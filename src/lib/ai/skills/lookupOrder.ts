import type { SkillDefinition } from "./types";
import { orderRepo, designRepo } from "../../repositories";

const lookupOrder: SkillDefinition = {
  name: "lookup_order",
  description:
    "Search for an order by order number, ID, or keyword. Use query 'recent' to list recent orders. Returns order details including customer info, garment details, and line items.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Order number (e.g. '2026-0042'), numeric ID, keyword to search, or 'recent' to list recent orders",
      },
    },
    required: ["query"],
  },
  requiresDbAccess: true,

  async execute(params) {
    const query = String(params.query ?? "").trim();
    if (!query) return "Please provide an order number, ID, keyword, or 'recent' to list recent orders.";

    // Handle "recent" and common variations
    const recentKeywords = ["recent", "latest", "last", "all", "my orders", "my recent orders"];
    if (recentKeywords.includes(query.toLowerCase())) {
      const recent = await orderRepo.getRecent(10);
      if (recent.length === 0) return "No orders found in the system.";
      return (
        `Recent orders (${recent.length}):\n` +
        recent
          .map(
            (o: any) =>
              `- ${o.order_number}: ${o.customer_name || "Unknown customer"} — ${o.status}${o.garment_type ? `, ${o.garment_type}` : ""} ${o.due_date ? `(due ${o.due_date})` : ""}`
          )
          .join("\n")
      );
    }

    // Try numeric ID first
    const id = parseInt(query, 10);
    if (!isNaN(id) && String(id) === query) {
      const order = await orderRepo.getWithCustomer(id);
      if (!order) return `No order found with ID ${id}.`;
      return await formatOrder(order);
    }

    // Text search (covers order_number, notes, garment_type)
    const results = await orderRepo.search(query);
    if (results.length === 0) return `No orders found matching "${query}".`;
    if (results.length === 1) {
      const full = await orderRepo.getWithCustomer(results[0].id);
      if (full) return await formatOrder(full);
    }

    return (
      `Found ${results.length} order(s) matching "${query}":\n` +
      results
        .map(
          (o: any) =>
            `- #${o.id}: ${o.order_number} — ${o.status}${o.garment_type ? `, ${o.garment_type}` : ""} (qty ${o.quantity})`
        )
        .join("\n")
    );
  },
};

async function formatOrder(o: any): Promise<string> {
  const lines = [`Order ${o.order_number} (#${o.id})`];
  lines.push(`Status: ${o.status}`);
  if (o.customer_name) lines.push(`Customer: ${o.customer_name}${o.customer_email ? ` (${o.customer_email})` : ""}`);
  lines.push(`Quantity: ${o.quantity}`);
  if (o.garment_type) lines.push(`Garment: ${o.garment_type}${o.garment_color ? ` — ${o.garment_color}` : ""}`);
  if (o.garment_brand_style) lines.push(`Style: ${o.garment_brand_style}`);
  if (o.due_date) lines.push(`Due: ${o.due_date}`);
  if (o.rush) lines.push("RUSH ORDER");
  if (o.price_per_unit) lines.push(`Price/unit: $${Number(o.price_per_unit).toFixed(2)}`);
  if (o.total_price) lines.push(`Total: $${Number(o.total_price).toFixed(2)}`);
  if (o.notes) lines.push(`Notes: ${o.notes}`);

  try {
    const lineItems = await orderRepo.getLineItemsWithDetails(o.id);
    if (lineItems.length > 0) {
      lines.push("\nDesigns on this order:");
      for (const li of lineItems) {
        lines.push(`  - ${li.design_name || "Unnamed"} (${li.placement || "no placement"})`);
        if (li.thread_profile_id) {
          try {
            const colors = await designRepo.getColorsWithInventory(li.thread_profile_id);
            if (colors.length > 0) {
              lines.push(`    Thread colors:`);
              for (const c of colors) {
                let label = `      - ${c.color_name}`;
                if (c.thread_brand && c.color_code) label += ` (${c.thread_brand} ${c.color_code})`;
                else if (c.color_code) label += ` (${c.color_code})`;
                if (c.quantity_on_hand != null) {
                  label += ` — ${c.quantity_on_hand} on hand`;
                  if (c.minimum_stock != null && c.quantity_on_hand <= c.minimum_stock) {
                    label += ` [LOW STOCK]`;
                  }
                }
                if (c.spool_id) label += ` (spool ID: ${c.spool_id})`;
                lines.push(label);
              }
            }
          } catch {
            // Thread color data may not be available
          }
        }
      }
    }
  } catch {
    // Line items may not be available
  }

  return lines.join("\n");
}

export default lookupOrder;
