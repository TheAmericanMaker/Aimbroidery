import type { SkillDefinition } from "./types";
import { prospectRepo } from "../../repositories";

const lookupProspect: SkillDefinition = {
  name: "lookup_prospect",
  description:
    "Search for a prospect by name, location, or ID. Use query 'all' or 'list' to show all prospects. Returns prospect details including type, status, contacts, and outreach history.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Prospect name, location, numeric ID, or 'all'/'list' to show all prospects",
      },
    },
    required: ["query"],
  },
  requiresDbAccess: true,

  async execute(params) {
    const q = String(params.query ?? "").trim();
    if (!q) return "Please provide a prospect name, location, ID, or 'all' to list all prospects.";

    // Handle "all", "list", "recent" queries
    const listKeywords = ["all", "list", "recent", "prospects", "all prospects", "my prospects"];
    if (listKeywords.includes(q.toLowerCase())) {
      const all = await prospectRepo.getAll();
      if (all.length === 0) return "No prospects found in the system.";
      const shown = all.slice(0, 15);
      return (
        `Prospects (${all.length} total):\n` +
        shown
          .map(
            (p: any) =>
              `- #${p.id}: ${p.name} (${p.type}) [${p.status}]${p.location ? ` — ${p.location}` : ""}`
          )
          .join("\n") +
        (all.length > 15 ? `\n... and ${all.length - 15} more` : "")
      );
    }

    // Try numeric ID first
    const id = parseInt(q, 10);
    if (!isNaN(id) && String(id) === q) {
      const prospect = await prospectRepo.getById(id);
      if (!prospect) return `No prospect found with ID ${id}.`;
      return await formatProspect(prospect);
    }

    // Text search
    const results = await prospectRepo.search(q);
    if (results.length === 0) return `No prospects found matching "${q}".`;
    if (results.length === 1) {
      const full = await prospectRepo.getById(results[0].id);
      if (full) return await formatProspect(full);
    }

    return (
      `Found ${results.length} prospect(s) matching "${q}":\n` +
      results
        .map(
          (p) =>
            `- #${p.id}: ${p.name} (${p.type}) [${p.status}]${p.location ? ` — ${p.location}` : ""}`
        )
        .join("\n")
    );
  },
};

async function formatProspect(p: any): Promise<string> {
  const lines = [`Prospect #${p.id}: ${p.name}`];
  lines.push(`Type: ${p.type}`);
  lines.push(`Status: ${p.status}`);
  if (p.location) lines.push(`Location: ${p.location}`);
  if (p.description) lines.push(`Description: ${p.description}`);
  if (p.event_name) lines.push(`Event: ${p.event_name}`);
  if (p.event_date) lines.push(`Event Date: ${p.event_date}`);
  if (p.website) lines.push(`Website: ${p.website}`);
  if (p.notes) lines.push(`Notes: ${p.notes}`);

  // Include contacts
  const contacts = await prospectRepo.getContacts(p.id);
  if (contacts.length > 0) {
    lines.push(`\nContacts (${contacts.length}):`);
    for (const c of contacts) {
      lines.push(
        `  - ${c.name}${c.title ? ` (${c.title})` : ""}${c.email ? ` — ${c.email}` : ""}${c.phone ? ` — ${c.phone}` : ""}${c.is_primary ? " [PRIMARY]" : ""}`
      );
    }
  }

  // Include outreach summary
  const outreach = await prospectRepo.getOutreach(p.id);
  if (outreach.length > 0) {
    lines.push(`\nOutreach (${outreach.length}):`);
    for (const o of outreach) {
      lines.push(
        `  - ${o.outreach_type} [${o.status}] ${o.subject ?? "(no subject)"} — ${o.created_at}`
      );
    }
  }

  return lines.join("\n");
}

export default lookupProspect;
