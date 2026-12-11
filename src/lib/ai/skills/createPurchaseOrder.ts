import type { SkillDefinition, WriteActionPayload } from "./types";
import { purchaseOrderRepo, threadSpoolRepo } from "../../repositories";

function generatePONumber(): string {
  const year = new Date().getFullYear();
  const seq = String(Math.floor(Math.random() * 999) + 1).padStart(3, "0");
  return `PO-${year}-${seq}`;
}

const createPurchaseOrder: SkillDefinition = {
  name: "create_purchase_order",
  description:
    "Create a purchase order (PO) to restock thread spools or supplies. Provide a supplier name and the thread color codes to order. The PO will be created in draft status for review before ordering.",
  parameters: {
    type: "object",
    properties: {
      supplier: {
        type: "string",
        description: "Supplier or vendor name (e.g. 'Amazon', 'Gunold', 'Madeira USA')",
      },
      items: {
        type: "string",
        description:
          "Comma-separated thread color codes or spool IDs to order (e.g. '1532, 2001, 0501' or 'ID:7, ID:18')",
      },
      quantities: {
        type: "string",
        description:
          "Optional: comma-separated quantities matching each item. If omitted, defaults to each item's minimum_stock value.",
      },
      notes: {
        type: "string",
        description: "Optional notes for this purchase order",
      },
    },
    required: ["supplier", "items"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,
  requiredPermission: "manage_inventory",

  async execute(params) {
    const payload = await this.buildAction!(params);
    return `[ACTION_PENDING] ${payload.summary}`;
  },

  async buildAction(params): Promise<WriteActionPayload> {
    const supplier = String(params.supplier ?? "").trim();
    if (!supplier) {
      throw new Error("A supplier name is required.");
    }

    const itemsStr = String(params.items ?? "").trim();
    if (!itemsStr) {
      throw new Error("At least one item (color code or spool ID) is required.");
    }

    const allSpools = await threadSpoolRepo.getAll();
    const itemTokens = itemsStr.split(",").map((s) => s.trim()).filter(Boolean);
    const quantityTokens = params.quantities
      ? String(params.quantities).split(",").map((s) => parseInt(s.trim(), 10))
      : [];

    const resolvedItems: {
      spool_id: number;
      color_name: string;
      color_code: string;
      thread_brand: string;
      quantity: number;
      unit_cost: number | null;
    }[] = [];

    for (let i = 0; i < itemTokens.length; i++) {
      const token = itemTokens[i];
      let spool: any;

      // Try ID:N format
      const idMatch = token.match(/^ID:?\s*(\d+)$/i);
      if (idMatch) {
        const id = parseInt(idMatch[1], 10);
        spool = allSpools.find((s) => s.id === id);
        if (!spool) throw new Error(`No thread spool found with ID ${id}.`);
      } else {
        // Try color code match
        spool = allSpools.find(
          (s: any) => (s.color_code ?? "").toLowerCase() === token.toLowerCase()
        );
        if (!spool) {
          // Try color name match
          spool = allSpools.find(
            (s: any) => (s.color_name ?? "").toLowerCase() === token.toLowerCase()
          );
        }
        if (!spool) {
          throw new Error(`No thread spool found matching "${token}". Use check_inventory to find valid color codes.`);
        }
      }

      const qty = quantityTokens[i] && !isNaN(quantityTokens[i])
        ? quantityTokens[i]
        : Math.max((spool as any).minimum_stock || 2, 1);

      resolvedItems.push({
        spool_id: spool.id,
        color_name: (spool as any).color_name,
        color_code: (spool as any).color_code,
        thread_brand: (spool as any).thread_brand,
        quantity: qty,
        unit_cost: (spool as any).cost_per_spool ?? null,
      });
    }

    const totalCost = resolvedItems.reduce(
      (sum, item) => sum + (item.unit_cost ?? 0) * item.quantity,
      0
    );
    const poNumber = generatePONumber();

    const displayFields: { label: string; value: string }[] = [
      { label: "PO Number", value: poNumber },
      { label: "Supplier", value: supplier },
      { label: "Status", value: "Draft" },
    ];

    for (const item of resolvedItems) {
      displayFields.push({
        label: `${item.thread_brand} ${item.color_code}`,
        value: `${item.color_name} × ${item.quantity}${item.unit_cost ? ` ($${(item.unit_cost * item.quantity).toFixed(2)})` : ""}`,
      });
    }

    if (totalCost > 0) {
      displayFields.push({ label: "Estimated Total", value: `$${totalCost.toFixed(2)}` });
    }

    if (params.notes) {
      displayFields.push({ label: "Notes", value: String(params.notes) });
    }

    const itemSummary = resolvedItems.map((i) => `${i.thread_brand} ${i.color_code}`).join(", ");
    const summary = `Create purchase order ${poNumber} from ${supplier} — ${resolvedItems.length} item(s): ${itemSummary}`;

    return {
      skillName: "create_purchase_order",
      actionType: "create_purchase_order",
      summary,
      details: {
        po_number: poNumber,
        supplier,
        items: resolvedItems,
        notes: params.notes || null,
        total_cost: totalCost,
      },
      displayFields,
    };
  },

  async executeConfirmed(payload, userId) {
    const d = payload.details;
    const items = d.items as any[];

    const { lastInsertId } = await purchaseOrderRepo.create({
      po_number: String(d.po_number),
      supplier: String(d.supplier),
      status: "draft",
      order_date: new Date().toISOString().split("T")[0],
      notes: d.notes ? String(d.notes) : null,
      created_by: userId,
    });

    for (const item of items) {
      await purchaseOrderRepo.addItem(lastInsertId, {
        thread_spool_id: item.spool_id,
        quantity_ordered: item.quantity,
        unit_cost: item.unit_cost,
      });
    }

    return `Purchase order ${d.po_number} created in draft status (ID: ${lastInsertId}) with ${items.length} item(s). Go to Purchase Orders to review and mark as ordered.`;
  },
};

export default createPurchaseOrder;
