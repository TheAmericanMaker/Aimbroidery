import type { SkillDefinition, WriteActionPayload } from "./types";
import { orderRepo } from "../../repositories";
import { logStatusChange } from "../../statusLog";

const updateOrderStatus: SkillDefinition = {
  name: "update_order_status",
  description:
    "Update the status of an existing order. Provide the order ID and the new status. The change will be previewed for user confirmation.",
  parameters: {
    type: "object",
    properties: {
      order_id: {
        type: "number",
        description: "The order ID to update",
      },
      new_status: {
        type: "string",
        description: "The new status for the order",
        enum: [
          "quote",
          "approved",
          "in_production",
          "completed",
          "delivered",
          "cancelled",
        ],
      },
    },
    required: ["order_id", "new_status"],
  },
  requiresDbAccess: true,
  requiresConfirmation: true,
  requiredPermission: "edit_orders",

  async execute(params) {
    const payload = await this.buildAction!(params);
    return `[ACTION_PENDING] ${payload.summary}`;
  },

  async buildAction(params): Promise<WriteActionPayload> {
    const orderId = Number(params.order_id);
    if (!orderId || isNaN(orderId)) {
      throw new Error("A valid order_id is required.");
    }
    const validStatuses = ["quote", "approved", "in_production", "completed", "delivered", "cancelled"];
    const newStatus = String(params.new_status);
    if (!validStatuses.includes(newStatus)) {
      throw new Error(`Invalid status "${newStatus}". Must be one of: ${validStatuses.join(", ")}`);
    }

    const order = await orderRepo.getById(orderId);
    if (!order) {
      throw new Error(`Order #${orderId} not found.`);
    }

    const displayFields: { label: string; value: string }[] = [
      { label: "Order", value: order.order_number },
      { label: "Current Status", value: order.status },
      { label: "New Status", value: newStatus },
    ];

    const summary = `Update order ${order.order_number} from "${order.status}" to "${newStatus}"`;

    return {
      skillName: "update_order_status",
      actionType: "update_order_status",
      summary,
      details: {
        order_id: orderId,
        old_status: order.status,
        new_status: newStatus,
        order_number: order.order_number,
      },
      displayFields,
    };
  },

  async executeConfirmed(payload, userId) {
    const d = payload.details;
    const orderId = Number(d.order_id);
    const newStatus = String(d.new_status);
    const oldStatus = String(d.old_status);
    const orderNumber = String(d.order_number);

    await orderRepo.updateStatus(orderId, newStatus);
    await logStatusChange("order", orderId, oldStatus, newStatus, userId);

    return `Order ${orderNumber} status updated from "${oldStatus}" to "${newStatus}".`;
  },
};

export default updateOrderStatus;
