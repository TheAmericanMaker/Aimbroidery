import type { SkillDefinition, WriteActionPayload } from "./types";
import { orderRepo, customerRepo, invoiceRepo, settingsRepo } from "../../repositories";

const createInvoice: SkillDefinition = {
  name: "create_invoice",
  description:
    "Create a new invoice for an order. Requires order_id. Tax rate defaults to shop settings. The invoice will be previewed for user confirmation.",
  parameters: {
    type: "object",
    properties: {
      order_id: {
        type: "number",
        description: "The order ID to invoice",
      },
      notes: {
        type: "string",
        description: "Invoice notes",
      },
      discount: {
        type: "number",
        description: "Discount amount in dollars",
      },
      tax_rate: {
        type: "number",
        description: "Tax rate as a percentage (e.g. 8.25). Defaults to shop settings.",
      },
    },
    required: ["order_id"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,
  requiredPermission: "create_invoices",

  async execute(params) {
    const payload = await this.buildAction!(params);
    return `[ACTION_PENDING] ${payload.summary}`;
  },

  async buildAction(params): Promise<WriteActionPayload> {
    const orderId = Number(params.order_id);
    if (!orderId || isNaN(orderId)) {
      throw new Error("A valid order_id is required to create an invoice.");
    }
    const order = await orderRepo.getById(orderId);
    if (!order) {
      throw new Error(`Order #${orderId} not found.`);
    }

    const customer = await customerRepo.getById(order.customer_id);
    const customerName = customer?.name || `Customer #${order.customer_id}`;

    // Get tax rate from params or settings, guarding against NaN
    let taxRate: number;
    if (params.tax_rate != null) {
      taxRate = Number(params.tax_rate);
      if (isNaN(taxRate)) taxRate = 0;
    } else {
      const storedRate = await settingsRepo.get("tax_rate");
      taxRate = storedRate ? parseFloat(storedRate) : 0;
      if (isNaN(taxRate)) taxRate = 0;
    }

    const rawDiscount = params.discount ? Number(params.discount) : 0;
    const discount = isNaN(rawDiscount) ? 0 : rawDiscount;
    const subtotal = order.total_price || 0;
    const taxableAmount = subtotal - discount;
    const taxAmount = taxableAmount > 0 ? taxableAmount * (taxRate / 100) : 0;
    const total = taxableAmount + taxAmount;

    // Generate invoice number preview
    const prefix = (await settingsRepo.get("invoice_prefix")) || "INV-";
    const allInvoices = await invoiceRepo.getAll();
    const nextNum = allInvoices.length + 1;
    const invoiceNumber = `${prefix}${String(nextNum).padStart(4, "0")}`;

    const displayFields: { label: string; value: string }[] = [
      { label: "Invoice #", value: invoiceNumber },
      { label: "Order", value: order.order_number },
      { label: "Customer", value: customerName },
      { label: "Subtotal", value: `$${subtotal.toFixed(2)}` },
    ];
    if (discount > 0) {
      displayFields.push({ label: "Discount", value: `-$${discount.toFixed(2)}` });
    }
    displayFields.push(
      { label: "Tax", value: `$${taxAmount.toFixed(2)} (${taxRate}%)` },
      { label: "Total", value: `$${total.toFixed(2)}` }
    );
    if (params.notes) {
      displayFields.push({ label: "Notes", value: String(params.notes) });
    }

    const summary = `Create invoice ${invoiceNumber} for order ${order.order_number} — $${total.toFixed(2)}`;

    return {
      skillName: "create_invoice",
      actionType: "create_invoice",
      summary,
      details: {
        order_id: orderId,
        customer_id: order.customer_id,
        subtotal,
        tax_rate: taxRate,
        tax_amount: taxAmount,
        discount,
        total,
        notes: params.notes || null,
      },
      displayFields,
    };
  },

  async executeConfirmed(payload, userId) {
    const d = payload.details;

    // Re-generate invoice number at confirm time to avoid collisions
    const prefix = (await settingsRepo.get("invoice_prefix")) || "INV-";
    const allInvoices = await invoiceRepo.getAll();
    const nextNum = allInvoices.length + 1;
    const invoiceNumber = `${prefix}${String(nextNum).padStart(4, "0")}`;

    const today = new Date().toISOString().split("T")[0];
    // Default due date: 30 days from now
    const dueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0];

    const result = await invoiceRepo.create({
      invoice_number: invoiceNumber,
      order_id: Number(d.order_id),
      customer_id: Number(d.customer_id),
      status: "draft",
      subtotal: Number(d.subtotal),
      tax_rate: Number(d.tax_rate),
      tax_amount: Number(d.tax_amount),
      discount: Number(d.discount),
      total: Number(d.total),
      issue_date: today,
      due_date: dueDate,
      paid_date: null,
      payment_method: null,
      notes: d.notes ? String(d.notes) : null,
      card_fee_rate: 0,
      card_fee_amount: 0,
      created_by: userId,
    });

    return `Invoice ${invoiceNumber} created successfully (ID: ${result.lastInsertId}). Status: draft.`;
  },
};

export default createInvoice;
