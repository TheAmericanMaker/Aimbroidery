import type { SkillDefinition } from "./types";
import { designRepo, customerRepo } from "../../repositories";

const lookupDesign: SkillDefinition = {
  name: "lookup_design",
  description:
    "Search for a design by name, ID, or keyword. Use query 'all' or 'recent' to list designs. Returns design details including dimensions, stitch count, versions, and customer info.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "Design name, numeric ID, keyword to search, or 'all'/'recent' to list designs",
      },
    },
    required: ["query"],
  },
  requiresDbAccess: true,

  async execute(params) {
    const query = String(params.query ?? "").trim();
    if (!query) return "Please provide a design name, ID, keyword, or 'all' to list designs.";

    // Handle "all", "list", "recent" queries
    const listKeywords = ["all", "list", "recent", "designs", "my designs", "all designs"];
    if (listKeywords.includes(query.toLowerCase())) {
      const all = await designRepo.getAll();
      if (all.length === 0) return "No designs found in the system.";
      const shown = all.slice(0, 15);
      return (
        `Designs (${all.length} total):\n` +
        shown
          .map(
            (d: any) =>
              `- #${d.id}: ${d.name} — ${d.status}${d.stitch_count ? `, ${d.stitch_count.toLocaleString()} stitches` : ""}${d.placement ? ` (${d.placement})` : ""}`
          )
          .join("\n") +
        (all.length > 15 ? `\n... and ${all.length - 15} more` : "")
      );
    }

    // Try numeric ID first
    const id = parseInt(query, 10);
    if (!isNaN(id) && String(id) === query) {
      const design = await designRepo.getById(id);
      if (!design) return `No design found with ID ${id}.`;
      return await formatDesign(design);
    }

    // Text search
    const results = await designRepo.search(query);
    if (results.length === 0) return `No designs found matching "${query}".`;
    if (results.length === 1) {
      const full = await designRepo.getById(results[0].id);
      if (full) return await formatDesign(full);
    }

    return (
      `Found ${results.length} design(s) matching "${query}":\n` +
      results
        .map(
          (d: any) =>
            `- #${d.id}: ${d.name} — ${d.status}${d.placement ? ` (${d.placement})` : ""}${d.stitch_count ? `, ${d.stitch_count.toLocaleString()} stitches` : ""}`
        )
        .join("\n") +
      "\n\nUse a specific design ID to see full details including customer and thread colors."
    );
  },
};

async function formatDesign(d: any): Promise<string> {
  const lines = [`Design #${d.id}: ${d.name}`];
  lines.push(`Status: ${d.status}`);
  lines.push(`Decoration: ${d.decoration_type}`);
  if (d.description) lines.push(`Description: ${d.description}`);
  if (d.placement) lines.push(`Placement: ${d.placement}`);
  if (d.stitch_count) lines.push(`Stitch count: ${d.stitch_count.toLocaleString()}`);
  if (d.width_inches && d.height_inches)
    lines.push(`Size: ${d.width_inches}" × ${d.height_inches}"`);
  if (d.notes) lines.push(`Notes: ${d.notes}`);

  if (d.customer_id) {
    try {
      const customer = await customerRepo.getById(d.customer_id);
      if (customer) lines.push(`Customer: ${customer.name} (ID: ${customer.id})`);
      else lines.push(`Customer ID: ${d.customer_id}`);
    } catch {
      lines.push(`Customer ID: ${d.customer_id}`);
    }
  }

  try {
    const versions = await designRepo.getVersions(d.id);
    if (versions.length > 0) {
      lines.push(`\nVersions (${versions.length}):`);
      for (const v of versions.slice(0, 5)) {
        lines.push(
          `  - v${v.version_number}${v.label ? ` (${v.label})` : ""}${v.is_production_ready ? " [production ready]" : ""}${v.change_notes ? ` — ${v.change_notes}` : ""}`
        );
        // Fetch thread colors for this version's profiles
        try {
          const profiles = await designRepo.getProfiles(v.id);
          for (const profile of profiles) {
            const colors = await designRepo.getColorsWithInventory(profile.id);
            if (colors.length > 0) {
              const profileLabel = profile.name || "Default";
              lines.push(`    Thread colors${profiles.length > 1 ? ` [${profileLabel}]` : ""}:`);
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
          }
        } catch {
          // Thread color data may not be available
        }
      }
      if (versions.length > 5) lines.push(`  ... and ${versions.length - 5} more`);
    }
  } catch {
    // Versions may not be available
  }

  return lines.join("\n");
}

export default lookupDesign;
