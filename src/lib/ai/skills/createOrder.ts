import type { SkillDefinition, WriteActionPayload } from "./types";
import { orderRepo, customerRepo } from "../../repositories";

const createOrder: SkillDefinition = {
  name: "create_order",
  description:
    "Create a new CUSTOMER order (for selling embroidery services to a customer). Requires customer_id and quantity at minimum. NOT for purchasing/restocking supplies — use adjust_inventory for that. IMPORTANT: Pack all detail that doesn't have its own field into 'notes' — size breakdowns, design placements, thread colors, production instructions, delivery info, and special requirements. The order will be previewed for user confirmation before being saved.",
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
      garment_source: {
        type: "string",
        description: "Who provides the garments",
        enum: ["customer", "shop"],
      },
      garment_supplier: {
        type: "string",
        description: "Garment supplier name (e.g. SanMar, S&S Activewear)",
      },
      due_date: {
        type: "string",
        description: "Due date in YYYY-MM-DD format",
      },
      rush: {
        type: "string",
        description: "Whether this is a rush order (yes/no)",
        enum: ["yes", "no"],
      },
      notes: {
        type: "string",
        description: "Order notes",
      },
      price_per_unit: {
        type: "number",
        description: "Price per unit/garment",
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
      throw new Error("A valid customer_id is required to create an order.");
    }
    const quantity = Number(params.quantity);
    if (!quantity || isNaN(quantity) || quantity <= 0) {
      throw new Error("A valid quantity (greater than 0) is required.");
    }
    const pricePerUnit = params.price_per_unit ? Number(params.price_per_unit) : null;
    const totalPrice = pricePerUnit && !isNaN(pricePerUnit) ? pricePerUnit * quantity : null;
    const isRush = params.rush === "yes" ? 1 : 0;

    const customer = await customerRepo.getById(customerId);
    if (!customer) {
      throw new Error(`Customer #${customerId} not found.`);
    }
    const customerName = customer.name;

    const displayFields: { label: string; value: string }[] = [
      { label: "Customer", value: customerName },
      { label: "Quantity", value: String(quantity) },
    ];

    if (params.garment_type) {
      displayFields.push({ label: "Garment", value: String(params.garment_type) });
    }
    if (params.garment_color) {
      displayFields.push({ label: "Color", value: String(params.garment_color) });
    }
    if (params.garment_brand_style) {
      displayFields.push({ label: "Brand/Style", value: String(params.garment_brand_style) });
    }
    if (params.garment_source) {
      displayFields.push({ label: "Garment Source", value: params.garment_source === "customer" ? "Customer-provided" : "Shop-sourced" });
    }
    if (params.garment_supplier) {
      displayFields.push({ label: "Supplier", value: String(params.garment_supplier) });
    }
    if (params.due_date) {
      displayFields.push({ label: "Due Date", value: String(params.due_date) });
    }
    if (isRush) {
      displayFields.push({ label: "Rush", value: "Yes" });
    }
    if (totalPrice != null) {
      displayFields.push({ label: "Total", value: `$${totalPrice.toFixed(2)}` });
    }
    if (params.notes) {
      displayFields.push({ label: "Notes", value: String(params.notes) });
    }

    const summary = `Create order for ${customerName} — ${quantity} ${params.garment_type || "item(s)"}`;

    return {
      skillName: "create_order",
      actionType: "create_order",
      summary,
      details: {
        customer_id: customerId,
        quantity,
        garment_type: params.garment_type || null,
        garment_color: params.garment_color || null,
        garment_brand_style: params.garment_brand_style || null,
        garment_source: params.garment_source || null,
        garment_supplier: params.garment_supplier || null,
        due_date: params.due_date || null,
        rush: isRush,
        notes: params.notes || null,
        price_per_unit: pricePerUnit,
        total_price: totalPrice,
        status: "approved",
      },
      displayFields,
    };
  },

  async executeConfirmed(payload, userId) {
    const d = payload.details;

    // Generate order number at confirm time to avoid race conditions
    const year = new Date().getFullYear().toString();
    const count = await orderRepo.countForYear(`${year}-%`);
    const orderNumber = `${year}-${String(count + 1).padStart(4, "0")}`;

    const result = await orderRepo.create({
      order_number: orderNumber,
      customer_id: Number(d.customer_id),
      status: String(d.status),
      order_date: new Date().toISOString().split("T")[0],
      due_date: d.due_date ? String(d.due_date) : null,
      garment_type: d.garment_type ? String(d.garment_type) : null,
      garment_color: d.garment_color ? String(d.garment_color) : null,
      garment_brand_style: d.garment_brand_style ? String(d.garment_brand_style) : null,
      garment_source: d.garment_source ? String(d.garment_source) : null,
      garment_supplier: d.garment_supplier ? String(d.garment_supplier) : null,
      garment_cost: null,
      quantity: Number(d.quantity),
      price_per_unit: d.price_per_unit != null ? Number(d.price_per_unit) : null,
      total_price: d.total_price != null ? Number(d.total_price) : null,
      rush: Number(d.rush),
      notes: d.notes ? String(d.notes) : null,
      machine_assignment: null,
      created_by: userId,
    });

    return `Order ${orderNumber} created successfully (ID: ${result.lastInsertId}).`;
  },
};

export default createOrder;
