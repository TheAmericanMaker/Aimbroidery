import type { SkillDefinition } from "./types";
import { generateOutreach } from "../../prospectEngine";
import { prospectRepo } from "../../repositories";

const draftOutreach: SkillDefinition = {
  name: "draft_prospect_outreach",
  description:
    "Draft a personalized outreach email for a prospect. Generates a professional email tailored to the prospect's type (school, sports team, business, etc.) and any upcoming events. The email highlights relevant embroidery services.",
  parameters: {
    type: "object",
    properties: {
      prospect_id: {
        type: "string",
        description: "The numeric ID of the prospect to draft outreach for",
      },
      contact_id: {
        type: "string",
        description:
          "Optional: the numeric ID of a specific contact at the prospect organization",
      },
    },
    required: ["prospect_id"],
  },
  requiresDbAccess: true,

  async execute(params) {
    const prospectId = parseInt(String(params.prospect_id), 10);
    if (isNaN(prospectId)) return "Please provide a valid prospect ID.";

    const prospect = await prospectRepo.getById(prospectId);
    if (!prospect) return `No prospect found with ID ${prospectId}.`;

    let contact: { name: string; title: string | null; email: string | null } | null = null;

    if (params.contact_id) {
      const contactId = parseInt(String(params.contact_id), 10);
      if (!isNaN(contactId)) {
        const c = await prospectRepo.getContactById(contactId);
        if (c) contact = { name: c.name, title: c.title, email: c.email };
      }
    }

    // If no specific contact, try to find the primary contact
    if (!contact) {
      const contacts = await prospectRepo.getContacts(prospectId);
      const primary = contacts.find((c) => c.is_primary) || contacts[0];
      if (primary) {
        contact = { name: primary.name, title: primary.title, email: primary.email };
      }
    }

    try {
      const draft = await generateOutreach(prospect, contact);

      const lines = [
        "OUTREACH EMAIL DRAFT",
        "──────────────────────",
        `To: ${contact?.name ?? prospect.name}${contact?.email ? ` <${contact.email}>` : ""}`,
        `Subject: ${draft.subject}`,
        "",
        draft.body,
      ];

      return lines.join("\n");
    } catch (err: any) {
      return `Error drafting outreach: ${err?.message || "Unknown error"}`;
    }
  },
};

export default draftOutreach;
