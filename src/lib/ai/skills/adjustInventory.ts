import type { SkillDefinition, WriteActionPayload } from "./types";
import { threadSpoolRepo, supplyRepo, inventoryTxRepo } from "../../repositories";
import type { TransactionType } from "../../repositories/inventoryTransactionRepository";

const adjustInventory: SkillDefinition = {
  name: "adjust_inventory",
  description:
    "Adjust inventory quantity for a thread spool or supply item. Use this for manual corrections, production use tracking, waste/breakage, and initial stock setup. For restocking and purchase orders, use create_purchase_order instead. Provide item_type and quantity_change (positive to add, negative to subtract). For threads, you can use color_code (e.g. '1532') instead of item_id. The adjustment will be previewed for user confirmation.",
  parameters: {
    type: "object",
    properties: {
      item_type: {
        type: "string",
        description: "Whether this is a thread spool or supply item",
        enum: ["thread", "supply"],
      },
      item_id: {
        type: "number",
        description: "The numeric ID of the thread spool or supply item. Use check_inventory to find the ID first.",
      },
      color_code: {
        type: "string",
        description: "Alternative to item_id for threads: the color code (e.g. '1532', '2001'). Will look up the matching spool ID automatically.",
      },
      quantity_change: {
        type: "number",
        description:
          "Amount to adjust (positive to add stock, negative to subtract)",
      },
      transaction_type: {
        type: "string",
        description: "Type of inventory transaction",
        enum: [
          "production_use",
          "manual_adjustment",
          "received_shipment",
          "waste_breakage",
          "initial_stock",
        ],
      },
      notes: {
        type: "string",
        description: "Notes about this adjustment",
      },
    },
    required: ["item_type", "quantity_change"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,
  requiredPermission: "manage_inventory",

  async execute(params) {
    const payload = await this.buildAction!(params);
    return `[ACTION_PENDING] ${payload.summary}`;
  },

  async buildAction(params): Promise<WriteActionPayload> {
    const itemType = String(params.item_type ?? "thread");
    if (itemType !== "thread" && itemType !== "supply") {
      throw new Error(`Invalid item_type "${itemType}". Must be "thread" or "supply".`);
    }

    // Resolve item_id: accept numeric ID directly, or look up by color_code for threads
    let itemId = params.item_id ? Number(params.item_id) : NaN;

    if ((isNaN(itemId) || !itemId) && params.color_code && itemType === "thread") {
      const code = String(params.color_code).trim();
      const allSpools = await threadSpoolRepo.getAll();
      const match = allSpools.find(
        (s: any) => (s.color_code ?? "").toLowerCase() === code.toLowerCase()
      );
      if (!match) {
        throw new Error(`No thread spool found with color code "${code}". Use check_inventory to find the correct code.`);
      }
      itemId = match.id;
    }

    if (!itemId || isNaN(itemId)) {
      throw new Error("A valid item_id or color_code is required. Use check_inventory to find the item ID.");
    }
    const qtyChange = Number(params.quantity_change);
    if (isNaN(qtyChange)) {
      throw new Error("A valid quantity_change number is required.");
    }
    const validTxTypes = ["production_use", "manual_adjustment", "received_shipment", "waste_breakage", "initial_stock"];
    const rawTxType = String(params.transaction_type ?? "manual_adjustment");
    const txType = (validTxTypes.includes(rawTxType) ? rawTxType : "manual_adjustment") as TransactionType;

    let itemName: string;
    let currentQty: number;

    if (itemType === "thread") {
      const allSpools = await threadSpoolRepo.getAll();
      const spool = allSpools.find((s) => s.id === itemId);
      if (!spool) throw new Error(`Thread spool #${itemId} not found.`);
      itemName = `${spool.thread_brand} ${spool.color_code} ${spool.color_name}`;
      currentQty = spool.quantity_on_hand;
    } else {
      const supply = await supplyRepo.getById(itemId);
      if (!supply) throw new Error(`Supply item #${itemId} not found.`);
      itemName = supply.name + (supply.variant ? ` (${supply.variant})` : "");
      currentQty = supply.quantity_on_hand;
    }

    const newQty = Math.max(0, currentQty + qtyChange);
    const changeStr = qtyChange >= 0 ? `+${qtyChange}` : String(qtyChange);

    const displayFields: { label: string; value: string }[] = [
      { label: "Item", value: itemName },
      { label: "Type", value: itemType === "thread" ? "Thread Spool" : "Supply" },
      { label: "Current Qty", value: String(currentQty) },
      { label: "Change", value: changeStr },
      { label: "New Qty", value: String(newQty) },
      { label: "Transaction", value: txType.replace(/_/g, " ") },
    ];
    if (params.notes) {
      displayFields.push({ label: "Notes", value: String(params.notes) });
    }

    const summary = `Adjust ${itemName} by ${changeStr} (${txType.replace(/_/g, " ")})`;

    return {
      skillName: "adjust_inventory",
      actionType: "adjust_inventory",
      summary,
      details: {
        item_type: itemType,
        item_id: itemId,
        quantity_change: qtyChange,
        transaction_type: txType,
        notes: params.notes || null,
      },
      displayFields,
    };
  },

  async executeConfirmed(payload, userId) {
    const d = payload.details;
    const itemType = String(d.item_type);
    const itemId = Number(d.item_id);
    const qtyChange = Number(d.quantity_change);
    const txType = String(d.transaction_type) as TransactionType;
    const notes = d.notes ? String(d.notes) : null;

    if (itemType === "thread") {
      await inventoryTxRepo.logThreadTransaction({
        thread_spool_id: itemId,
        transaction_type: txType,
        quantity_change: qtyChange,
        notes,
        created_by: userId,
      });
    } else {
      await inventoryTxRepo.logSupplyTransaction({
        supply_id: itemId,
        transaction_type: txType,
        quantity_change: qtyChange,
        notes,
        created_by: userId,
      });
    }

    const changeStr = qtyChange >= 0 ? `+${qtyChange}` : String(qtyChange);
    return `Inventory adjusted: ${changeStr} (${txType.replace(/_/g, " ")}). Transaction logged.`;
  },
};

export default adjustInventory;
