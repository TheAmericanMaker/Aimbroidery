import type { SkillDefinition } from "./types";
import { findContacts } from "../../prospectEngine";
import { prospectRepo } from "../../repositories";

const findProspectContact: SkillDefinition = {
  name: "find_prospect_contact",
  description:
    "Search for contact information (names, titles, emails, phone numbers) for a prospect organization. Looks for decision-makers like coaches, coordinators, managers, or directors who would handle custom apparel orders.",
  parameters: {
    type: "object",
    properties: {
      prospect_id: {
        type: "string",
        description: "The numeric ID of the prospect to find contacts for",
      },
    },
    required: ["prospect_id"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,

  async execute(params) {
    const prospectId = parseInt(String(params.prospect_id), 10);
    if (isNaN(prospectId)) return "Please provide a valid prospect ID.";

    const prospect = await prospectRepo.getById(prospectId);
    if (!prospect) return `No prospect found with ID ${prospectId}.`;

    try {
      const suggestions = await findContacts(prospect.name, prospect.location, prospect.website);
      if (suggestions.length === 0) {
        return `No contacts found for "${prospect.name}". Try adding contacts manually.`;
      }

      return (
        `Found ${suggestions.length} contact(s) for "${prospect.name}":\n\n` +
        suggestions
          .map(
            (c, i) =>
              `${i + 1}. ${c.name}${c.title ? ` — ${c.title}` : ""}${
                c.email ? `\n   Email: ${c.email}` : ""
              }${c.phone ? `\n   Phone: ${c.phone}` : ""}`
          )
          .join("\n\n")
      );
    } catch (err: any) {
      return `Error finding contacts: ${err?.message || "Unknown error"}`;
    }
  },

  async buildAction(params) {
    const prospectId = parseInt(String(params.prospect_id), 10);
    const prospect = await prospectRepo.getById(prospectId);
    if (!prospect) throw new Error("Prospect not found");

    const suggestions = await findContacts(prospect.name, prospect.location);

    return {
      skillName: "find_prospect_contact",
      actionType: "save_contacts",
      summary: `Save ${suggestions.length} contact(s) for "${prospect.name}"`,
      details: { prospect_id: prospectId, suggestions },
      displayFields: suggestions.map((c, i) => ({
        label: `Contact ${i + 1}`,
        value: `${c.name}${c.title ? ` (${c.title})` : ""}${c.email ? ` — ${c.email}` : ""}`,
      })),
    };
  },

  async executeConfirmed(payload, _userId) {
    const { prospect_id, suggestions } = payload.details as {
      prospect_id: number;
      suggestions: Array<{
        name: string;
        title: string | null;
        email: string | null;
        phone: string | null;
      }>;
    };

    let saved = 0;
    for (const c of suggestions) {
      await prospectRepo.addContact({
        prospect_id,
        name: c.name,
        title: c.title,
        email: c.email,
        phone: c.phone,
        source: "web_search",
        is_primary: saved === 0 ? 1 : 0,
      });
      saved++;
    }

    return `Saved ${saved} contact(s) for prospect #${prospect_id}.`;
  },
};

export default findProspectContact;
