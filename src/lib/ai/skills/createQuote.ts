import type { SkillDefinition, WriteActionPayload } from "./types";
import { orderRepo, customerRepo } from "../../repositories";

const createQuote: SkillDefinition = {
  name: "create_quote",
  description:
    "Create a new quote for a customer. A quote is an order with status 'quote' that can later be approved. Requires customer_id and quantity at minimum.",
  parameters: {
    type: "object",
    properties: {
      customer_id: {
        type: "number",
        description: "The customer's ID",
      },
      quantity: {
        type: "number",
        description: "Number of garments/items",
      },
      garment_type: {
        type: "string",
        description: "Type of garment (e.g. polo, t-shirt, hoodie)",
      },
      garment_color: {
        type: "string",
        description: "Garment color",
      },
      garment_brand_style: {
        type: "string",
        description: "Garment brand and style number",
      },
      due_date: {
        type: "string",
        description: "Due date in YYYY-MM-DD format",
      },
      notes: {
        type: "string",
        description: "Quote notes",
      },
      price_per_unit: {
        type: "number",
        description: "Quoted price per unit/garment",
      },
    },
    required: ["customer_id", "quantity"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,
  requiredPermission: "create_orders",

  async execute(params) {
    const payload = await this.buildAction!(params);
    return `[ACTION_PENDING] ${payload.summary}`;
  },

  async buildAction(params): Promise<WriteActionPayload> {
    const customerId = Number(params.customer_id);
    if (!customerId || isNaN(customerId)) {
      throw new Error("A valid customer_id is required to create a quote.");
    }
    const quantity = Number(params.quantity);
    if (!quantity || isNaN(quantity) || quantity <= 0) {
      throw new Error("A valid quantity (greater than 0) is required.");
    }
    const pricePerUnit = params.price_per_unit ? Number(params.price_per_unit) : null;
    const totalPrice = pricePerUnit && !isNaN(pricePerUnit) ? pricePerUnit * quantity : null;

    const customer = await customerRepo.getById(customerId);
    if (!customer) {
      throw new Error(`Customer #${customerId} not found.`);
    }
    const customerName = customer.name;

    const displayFields: { label: string; value: string }[] = [
      { label: "Type", value: "Quote" },
      { label: "Customer", value: customerName },
      { label: "Quantity", value: String(quantity) },
    ];

    if (params.garment_type) {
      displayFields.push({ label: "Garment", value: String(params.garment_type) });
    }
    if (params.garment_color) {
      displayFields.push({ label: "Color", value: String(params.garment_color) });
    }
    if (totalPrice != null) {
      displayFields.push({ label: "Quoted Total", value: `$${totalPrice.toFixed(2)}` });
    }
    if (params.notes) {
      displayFields.push({ label: "Notes", value: String(params.notes) });
    }

    const summary = `Create quote for ${customerName} — ${quantity} ${params.garment_type || "item(s)"}`;

    return {
      skillName: "create_quote",
      actionType: "create_quote",
      summary,
      details: {
        customer_id: customerId,
        quantity,
        garment_type: params.garment_type || null,
        garment_color: params.garment_color || null,
        garment_brand_style: params.garment_brand_style || null,
        due_date: params.due_date || null,
        rush: 0,
        notes: params.notes || null,
        price_per_unit: pricePerUnit,
        total_price: totalPrice,
        status: "quote",
      },
      displayFields,
    };
  },

  async executeConfirmed(payload, userId) {
    const d = payload.details;

    const year = new Date().getFullYear().toString();
    const count = await orderRepo.countForYear(`${year}-%`);
    const orderNumber = `${year}-${String(count + 1).padStart(4, "0")}`;

    const result = await orderRepo.create({
      order_number: orderNumber,
      customer_id: Number(d.customer_id),
      status: "quote",
      order_date: new Date().toISOString().split("T")[0],
      due_date: d.due_date ? String(d.due_date) : null,
      garment_type: d.garment_type ? String(d.garment_type) : null,
      garment_color: d.garment_color ? String(d.garment_color) : null,
      garment_brand_style: d.garment_brand_style ? String(d.garment_brand_style) : null,
      garment_source: null,
      garment_supplier: null,
      garment_cost: null,
      quantity: Number(d.quantity),
      price_per_unit: d.price_per_unit != null ? Number(d.price_per_unit) : null,
      total_price: d.total_price != null ? Number(d.total_price) : null,
      rush: 0,
      notes: d.notes ? String(d.notes) : null,
      machine_assignment: null,
      created_by: userId,
    });

    return `Quote ${orderNumber} created successfully (ID: ${result.lastInsertId}).`;
  },
};

export default createQuote;
