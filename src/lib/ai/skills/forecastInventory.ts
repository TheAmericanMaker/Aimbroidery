import type { SkillDefinition } from "./types";
import { threadSpoolRepo, supplyRepo } from "../../repositories";

const forecastInventory: SkillDefinition = {
  name: "forecast_inventory",
  description:
    "Predict thread and supply consumption based on upcoming orders and historical usage. Identifies items that will run out soon, suggests reorder quantities, and flags slow-moving inventory.",
  parameters: {
    type: "object",
    properties: {
      type: {
        type: "string",
        description: "What to forecast: thread spools, supplies, or both",
        enum: ["thread", "supply", "all"],
      },
    },
    required: ["type"],
  },
  requiresDbAccess: true,

  async execute(params) {
    let type = String(params.type ?? "all");
    if (!["thread", "supply", "all"].includes(type)) type = "all";

    const sections: string[] = [];

    if (type === "thread" || type === "all") {
      sections.push(await threadForecast());
    }
    if (type === "supply" || type === "all") {
      sections.push(await supplyForecast());
    }

    if (sections.every((s) => s.includes("No "))) {
      return "No inventory data available for forecasting. Add thread spools or supplies in the Inventory pages first.";
    }

    sections.push(
      "\nPresent this as an inventory forecast report. For items projected to run out, recommend specific reorder quantities. Flag any slow-moving items that may be tying up capital."
    );

    return sections.join("\n\n");
  },
};

async function threadForecast(): Promise<string> {
  const allSpools = await threadSpoolRepo.getAll();
  if (allSpools.length === 0) return "No thread spools in inventory.";

  const usageMap = await threadSpoolRepo.getUsageMap();
  const lines = [`Thread Inventory Forecast — ${allSpools.length} spool type(s)`];

  // Items currently below minimum
  const lowNow = allSpools.filter(
    (s: any) => s.quantity_on_hand <= (s.minimum_stock || 0)
  );
  if (lowNow.length > 0) {
    lines.push(`\nCRITICAL — ${lowNow.length} thread(s) already at or below minimum:`);
    for (const s of lowNow.slice(0, 10)) {
      const activeOrders = usageMap[s.id] || 0;
      lines.push(
        `  - ${s.thread_brand} ${s.color_code} ${s.color_name}: ${s.quantity_on_hand} on hand (min ${s.minimum_stock}), ${activeOrders} active order(s) using this thread`
      );
    }
    if (lowNow.length > 10) lines.push(`  ... and ${lowNow.length - 10} more`);
  }

  // Items with active orders that will go below minimum
  const atRisk = allSpools.filter((s: any) => {
    const active = usageMap[s.id] || 0;
    // Each active order uses approximately 1 spool's worth
    const projected = s.quantity_on_hand - active;
    return projected <= (s.minimum_stock || 0) && s.quantity_on_hand > (s.minimum_stock || 0);
  });

  if (atRisk.length > 0) {
    lines.push(
      `\nAT RISK — ${atRisk.length} thread(s) will fall below minimum based on active orders:`
    );
    for (const s of atRisk.slice(0, 10)) {
      const active = usageMap[s.id] || 0;
      lines.push(
        `  - ${s.thread_brand} ${s.color_code} ${s.color_name}: ${s.quantity_on_hand} on hand, ${active} order(s) pending → projected ${s.quantity_on_hand - active} remaining`
      );
    }
  }

  // Slow-moving: high stock but no active orders
  const slowMoving = allSpools
    .filter(
      (s: any) =>
        (usageMap[s.id] || 0) === 0 && s.quantity_on_hand > (s.minimum_stock || 0) * 2
    )
    .slice(0, 10);

  if (slowMoving.length > 0) {
    lines.push(
      `\nSLOW-MOVING — ${slowMoving.length} thread(s) with high stock and no active orders:`
    );
    for (const s of slowMoving) {
      lines.push(
        `  - ${s.thread_brand} ${s.color_code} ${s.color_name}: ${s.quantity_on_hand} on hand (min ${s.minimum_stock})`
      );
    }
  }

  if (lowNow.length === 0 && atRisk.length === 0) {
    lines.push("All threads are well-stocked for current order load.");
  }

  return lines.join("\n");
}

async function supplyForecast(): Promise<string> {
  const lowStock = await supplyRepo.getLowStock();
  const inventoryValue = await supplyRepo.getInventoryValue();
  const all = await supplyRepo.getAll();

  if (all.length === 0) return "No supplies in inventory.";

  const lines = [
    `Supply Inventory Forecast — ${all.length} item(s), total value: $${Number(inventoryValue).toFixed(2)}`,
  ];

  if (lowStock.length > 0) {
    lines.push(`\nNEED REORDER — ${lowStock.length} supply item(s) at or below minimum:`);
    for (const s of lowStock.slice(0, 10)) {
      const deficit = (s.minimum_stock || 0) - s.quantity_on_hand;
      const suggestedOrder = Math.max(deficit * 2, s.minimum_stock || 5);
      lines.push(
        `  - ${s.name}${s.brand ? ` (${s.brand})` : ""}: ${s.quantity_on_hand} ${s.unit || "units"} on hand (min ${s.minimum_stock}) — suggest ordering ${suggestedOrder} ${s.unit || "units"}`
      );
    }
    if (lowStock.length > 10) lines.push(`  ... and ${lowStock.length - 10} more`);
  } else {
    lines.push("All supplies are above minimum stock levels.");
  }

  return lines.join("\n");
}

export default forecastInventory;
