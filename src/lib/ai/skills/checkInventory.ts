import type { SkillDefinition } from "./types";
import { threadSpoolRepo, supplyRepo } from "../../repositories";

const checkInventory: SkillDefinition = {
  name: "check_inventory",
  description:
    "Check thread spool or supply inventory levels. Can show all stock, low stock alerts, or search for specific items.",
  parameters: {
    type: "object",
    properties: {
      type: {
        type: "string",
        description: "What to check: thread spools, general supplies, or both",
        enum: ["thread", "supply", "all"],
      },
      query: {
        type: "string",
        description:
          "Optional: filter by brand, color name, color code, or supply name",
      },
    },
    required: ["type"],
  },
  requiresDbAccess: true,

  async execute(params) {
    let type = String(params.type ?? "all");
    const query = String(params.query ?? "").trim().toLowerCase();

    // Normalize: any unrecognized type falls back to "all"
    if (type !== "thread" && type !== "supply" && type !== "all") {
      type = "all";
    }

    const sections: string[] = [];

    if (type === "thread" || type === "all") {
      sections.push(await threadSection(query));
    }
    if (type === "supply" || type === "all") {
      sections.push(await supplySection(query));
    }

    return sections.join("\n\n") || "No inventory data found.";
  },
};

async function threadSection(query: string): Promise<string> {
  const allSpools = await threadSpoolRepo.getAll();
  const usageMap = await threadSpoolRepo.getUsageMap();

  let spools = allSpools;
  if (query) {
    spools = allSpools.filter(
      (s: any) =>
        (s.thread_brand ?? "").toLowerCase().includes(query) ||
        (s.color_name ?? "").toLowerCase().includes(query) ||
        (s.color_code ?? "").toLowerCase().includes(query)
    );
  }

  if (spools.length === 0) {
    return query
      ? `No thread spools matching "${query}".`
      : "No thread spools in inventory.";
  }

  const lowStock = spools.filter(
    (s: any) => s.quantity_on_hand <= (s.minimum_stock || 0)
  );

  const lines = [`Thread Inventory: ${spools.length} spool type(s)`];
  if (lowStock.length > 0) {
    lines.push(`\nLOW STOCK ALERT — ${lowStock.length} thread(s) at or below minimum:`);
    for (const s of lowStock.slice(0, 10)) {
      const usage = usageMap[s.id] || 0;
      lines.push(
        `  - [ID ${s.id}] ${s.thread_brand} ${s.color_code} ${s.color_name}: ${s.quantity_on_hand} on hand (min ${s.minimum_stock})${usage > 0 ? `, used in ${usage} active order(s)` : ""}`
      );
    }
    if (lowStock.length > 10) lines.push(`  ... and ${lowStock.length - 10} more`);
    lines.push(`\nPresent this as an inventory report. List each low-stock thread with its brand, code, color name, quantity on hand, and minimum. This is inventory data, not color recommendations.`);
  } else {
    lines.push("No low stock alerts. All threads are at or above minimum stock levels.");
  }

  // Show top results if query was used — include spool ID so adjust_inventory can be called
  if (query && spools.length <= 10) {
    lines.push("\nMatching spools:");
    for (const s of spools) {
      const usage = usageMap[s.id] || 0;
      lines.push(
        `  - [ID ${s.id}] ${s.thread_brand} ${s.color_code} ${s.color_name}: ${s.quantity_on_hand} on hand${usage > 0 ? `, used in ${usage} order(s)` : ""}`
      );
    }
  }

  return lines.join("\n");
}

async function supplySection(query: string): Promise<string> {
  const lowStock = await supplyRepo.getLowStock();
  const inventoryValue = await supplyRepo.getInventoryValue();

  const lines = [`Supply Inventory (total value: $${Number(inventoryValue).toFixed(2)})`];

  if (query) {
    const all = await supplyRepo.getAll();
    const filtered = all.filter(
      (s: any) =>
        (s.name ?? "").toLowerCase().includes(query) ||
        (s.category ?? "").toLowerCase().includes(query) ||
        (s.brand ?? "").toLowerCase().includes(query)
    );
    if (filtered.length === 0) return `No supplies matching "${query}".`;
    lines.push(`\nMatching supplies (${filtered.length}):`);
    for (const s of filtered.slice(0, 10)) {
      lines.push(
        `  - ${s.name}${s.brand ? ` (${s.brand})` : ""}: ${s.quantity_on_hand} ${s.unit || "units"} on hand${s.quantity_on_hand <= (s.minimum_stock || 0) ? " [LOW]" : ""}`
      );
    }
    if (filtered.length > 10) lines.push(`  ... and ${filtered.length - 10} more`);
    return lines.join("\n");
  }

  if (lowStock.length > 0) {
    lines.push(`\nLOW STOCK ALERT — ${lowStock.length} supply item(s) at or below minimum:`);
    for (const s of lowStock.slice(0, 10)) {
      lines.push(
        `  - ${s.name}${s.brand ? ` (${s.brand})` : ""}: ${s.quantity_on_hand} ${s.unit || "units"} (min ${s.minimum_stock})`
      );
    }
    if (lowStock.length > 10) lines.push(`  ... and ${lowStock.length - 10} more`);
  } else {
    lines.push("No low stock alerts. All supplies are at or above minimum stock levels.");
  }

  return lines.join("\n");
}

export default checkInventory;
