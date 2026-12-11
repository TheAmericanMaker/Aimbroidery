import type { SkillDefinition } from "./types";
import { discoverProspects } from "../../prospectEngine";
import { prospectRepo } from "../../repositories";
import type { ProspectData } from "../../repositories/prospectRepository";

const searchProspects: SkillDefinition = {
  name: "search_prospects",
  description:
    "Search for potential embroidery customers in a geographic area. Finds schools, sports teams, businesses, events, churches, nonprofits, and other organizations that might need custom embroidery services. Requires web search API to be configured for best results.",
  parameters: {
    type: "object",
    properties: {
      location: {
        type: "string",
        description:
          "Geographic area to search (e.g. 'Springfield, IL', 'Portland, Oregon')",
      },
      types: {
        type: "string",
        description:
          "Comma-separated prospect types to focus on: school, sports_team, sports_league, business, church, nonprofit, event, government. Leave empty for all types.",
      },
    },
    required: ["location"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,

  async execute(params) {
    const location = String(params.location ?? "").trim();
    if (!location) return "Please provide a location to search.";

    const types = params.types
      ? String(params.types)
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : undefined;

    try {
      const suggestions = await discoverProspects(location, types);
      if (suggestions.length === 0) {
        return `No potential embroidery customers found in ${location}. Try broadening your search or checking your web search API configuration.`;
      }

      return (
        `Found ${suggestions.length} potential prospect(s) in ${location}:\n\n` +
        suggestions
          .map(
            (s, i) =>
              `${i + 1}. ${s.name} (${s.type})${s.location ? ` — ${s.location}` : ""}${
                s.description ? `\n   ${s.description}` : ""
              }${s.event_name ? `\n   Event: ${s.event_name}` : ""}${
                s.event_date ? ` (${s.event_date})` : ""
              }`
          )
          .join("\n\n")
      );
    } catch (err: any) {
      return `Error searching for prospects: ${err?.message || "Unknown error"}`;
    }
  },

  async buildAction(params) {
    const location = String(params.location ?? "").trim();
    const types = params.types
      ? String(params.types)
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : undefined;

    const suggestions = await discoverProspects(location, types);

    return {
      skillName: "search_prospects",
      actionType: "save_prospects",
      summary: `Save ${suggestions.length} prospect(s) found in ${location}`,
      details: { location, types, suggestions },
      displayFields: suggestions.map((s, i) => ({
        label: `Prospect ${i + 1}`,
        value: `${s.name} (${s.type})${s.location ? ` — ${s.location}` : ""}`,
      })),
    };
  },

  async executeConfirmed(payload, userId) {
    const { location, suggestions } = payload.details as {
      location: string;
      suggestions: Array<{
        name: string;
        type: string;
        location: string | null;
        description: string | null;
        event_name: string | null;
        event_date: string | null;
        website: string | null;
      }>;
    };

    // Log the search
    const search = await prospectRepo.logSearch({
      search_query: `Area search: ${location}`,
      location,
      result_count: suggestions.length,
      search_provider: "ai_web_search",
      created_by: userId,
    });

    // Save each prospect
    let saved = 0;
    for (const s of suggestions) {
      await prospectRepo.create({
        name: s.name,
        type: (s.type as ProspectData["type"]) || "other",
        location: s.location,
        description: s.description,
        event_name: s.event_name,
        event_date: s.event_date,
        website: s.website,
        source: "web_search",
        search_query: `Area search: ${location}`,
        search_id: search.lastInsertId,
        created_by: userId,
      });
      saved++;
    }

    return `Saved ${saved} prospect(s) from area search in ${location}. View them in the Customer Finder page.`;
  },
};

export default searchProspects;
