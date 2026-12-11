import type { SkillDefinition, WriteActionPayload } from "./types";
import { customerRepo } from "../../repositories";

const createCustomer: SkillDefinition = {
  name: "create_customer",
  description:
    "Create a new customer record. Use this when the user provides customer details for someone not yet in the system — for example during order intake. Requires at least a name. Returns the new customer ID so you can immediately use it with create_order.",
  parameters: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: "Customer or contact name",
      },
      company: {
        type: "string",
        description: "Company or organization name",
      },
      email: {
        type: "string",
        description: "Email address",
      },
      phone: {
        type: "string",
        description: "Phone number",
      },
      address: {
        type: "string",
        description: "Mailing or billing address",
      },
      notes: {
        type: "string",
        description: "Additional notes about the customer",
      },
    },
    required: ["name"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,
  requiredPermission: "create_customers",

  async execute(params) {
    const payload = await this.buildAction!(params);
    return `[ACTION_PENDING] ${payload.summary}`;
  },

  async buildAction(params): Promise<WriteActionPayload> {
    const name = String(params.name ?? "").trim();
    if (!name) throw new Error("A customer name is required.");

    const company = params.company ? String(params.company).trim() : null;
    const email = params.email ? String(params.email).trim() : null;
    const phone = params.phone ? String(params.phone).trim() : null;
    const address = params.address ? String(params.address).trim() : null;
    const notes = params.notes ? String(params.notes).trim() : null;

    // Check for possible duplicate
    const existing = await customerRepo.getAll();
    const nameLower = name.toLowerCase();
    const companyLower = company?.toLowerCase() ?? "";
    const duplicate = existing.find(
      (c) =>
        c.name.toLowerCase() === nameLower ||
        (companyLower && c.company?.toLowerCase() === companyLower),
    );

    const displayFields: { label: string; value: string }[] = [
      { label: "Name", value: name },
    ];
    if (company) displayFields.push({ label: "Company", value: company });
    if (email) displayFields.push({ label: "Email", value: email });
    if (phone) displayFields.push({ label: "Phone", value: phone });
    if (address) displayFields.push({ label: "Address", value: address });
    if (notes) displayFields.push({ label: "Notes", value: notes });
    if (duplicate) {
      displayFields.push({
        label: "Warning",
        value: `Possible duplicate — "${duplicate.name}"${duplicate.company ? ` (${duplicate.company})` : ""} already exists (ID: ${duplicate.id})`,
      });
    }

    const displayName = company || name;
    return {
      skillName: "create_customer",
      actionType: "create_customer",
      summary: `Create customer: "${displayName}"`,
      details: { name, company, email, phone, address, notes },
      displayFields,
    };
  },

  async executeConfirmed(payload) {
    const d = payload.details;
    const result = await customerRepo.create({
      name: String(d.name),
      company: (d.company as string) ?? null,
      email: (d.email as string) ?? null,
      phone: (d.phone as string) ?? null,
      address: (d.address as string) ?? null,
      notes: (d.notes as string) ?? null,
    });
    return `Customer "${d.company || d.name}" created (ID: ${result.lastInsertId}). You can now use customer_id ${result.lastInsertId} when creating orders.`;
  },
};

export default createCustomer;
