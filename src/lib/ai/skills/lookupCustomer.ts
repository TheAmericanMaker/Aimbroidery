import type { SkillDefinition } from "./types";
import { customerRepo } from "../../repositories";

const lookupCustomer: SkillDefinition = {
  name: "lookup_customer",
  description:
    "Search for a customer by name, company, email, or ID. Use query 'all' or 'list' to show all customers. Returns customer details including contact info and order/design counts.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Customer name, company name, email address, numeric ID, or 'all'/'list' to show all customers",
      },
    },
    required: ["query"],
  },
  requiresDbAccess: true,

  async execute(params) {
    const query = String(params.query ?? "").trim();
    if (!query) return "Please provide a customer name, company, ID, or 'all' to list all customers.";

    // Handle "all", "list", "recent" queries
    const listKeywords = ["all", "list", "recent", "customers", "my customers", "all customers"];
    if (listKeywords.includes(query.toLowerCase())) {
      const all = await customerRepo.getAll();
      if (all.length === 0) return "No customers found in the system.";
      const shown = all.slice(0, 15);
      return (
        `Customers (${all.length} total):\n` +
        shown
          .map(
            (c: any) =>
              `- #${c.id}: ${c.name}${c.company ? ` (${c.company})` : ""}${c.email ? ` — ${c.email}` : ""}${c.order_count ? `, ${c.order_count} order(s)` : ""}`
          )
          .join("\n") +
        (all.length > 15 ? `\n... and ${all.length - 15} more` : "")
      );
    }

    // Try numeric ID first
    const id = parseInt(query, 10);
    if (!isNaN(id) && String(id) === query) {
      const customer = await customerRepo.getById(id);
      if (!customer) return `No customer found with ID ${id}.`;
      return formatCustomer(customer);
    }

    // Text search
    const results = await customerRepo.search(query);
    if (results.length === 0) return `No customers found matching "${query}".`;
    if (results.length === 1) {
      const full = await customerRepo.getById(results[0].id);
      if (full) return formatCustomer(full);
    }

    return (
      `Found ${results.length} customer(s) matching "${query}":\n` +
      results
        .map(
          (c: any) =>
            `- #${c.id}: ${c.name}${c.company ? ` (${c.company})` : ""}${c.email ? ` — ${c.email}` : ""}`
        )
        .join("\n")
    );
  },
};

function formatCustomer(c: any): string {
  const lines = [`Customer #${c.id}: ${c.name}`];
  if (c.company) lines.push(`Company: ${c.company}`);
  if (c.email) lines.push(`Email: ${c.email}`);
  if (c.phone) lines.push(`Phone: ${c.phone}`);
  if (c.address) lines.push(`Address: ${c.address}`);
  if (c.notes) lines.push(`Notes: ${c.notes}`);
  if (c.order_count !== undefined) lines.push(`Orders: ${c.order_count}`);
  if (c.design_count !== undefined) lines.push(`Designs: ${c.design_count}`);
  return lines.join("\n");
}

export default lookupCustomer;
