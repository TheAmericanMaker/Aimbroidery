import type { SkillDefinition } from "./types";
import { orderRepo, invoiceRepo, taskRepo, threadSpoolRepo as spoolRepo } from "../../repositories";

const planDay: SkillDefinition = {
  name: "plan_day",
  description:
    "Analyze orders, invoices, inventory, and existing tasks to generate a suggested prioritized task list for a given date. Defaults to today. Use this when the user says 'plan my day', 'what should I work on', or 'help me prioritize'.",
  parameters: {
    type: "object",
    properties: {
      date: {
        type: "string",
        description: "Date to plan for (YYYY-MM-DD). Defaults to today.",
      },
    },
  },
  requiresDbAccess: true,

  async execute(params) {
    const targetDate = params.date
      ? String(params.date)
      : new Date().toISOString().split("T")[0];

    const suggestions: string[] = [];
    const existingTasks = await taskRepo.getByDate(targetDate);
    const existingTitles = new Set(existingTasks.map((t) => t.title.toLowerCase()));

    // 1. Orders due today or overdue
    try {
      const recent = await orderRepo.getRecent(50);
      const urgent = recent.filter((o: any) => {
        if (o.status === "completed" || o.status === "delivered" || o.status === "cancelled") return false;
        if (!o.due_date) return false;
        return o.due_date <= targetDate;
      });

      for (const order of urgent) {
        const isOverdue = order.due_date! < targetDate;
        const label = isOverdue ? "OVERDUE" : "DUE TODAY";
        const title = `${label}: ${order.order_number} — ${order.customer_name || "Unknown"}`;
        if (!existingTitles.has(title.toLowerCase())) {
          suggestions.push(
            `- [${label}] Work on order ${order.order_number} for ${order.customer_name || "Unknown"} (${order.status})` +
            ` — linked to order #${order.id}`
          );
        }
      }
    } catch { /* orders not available */ }

    // 2. Overdue invoices
    try {
      const invoices = await invoiceRepo.getAll();
      const overdue = invoices.filter(
        (inv: any) => inv.status !== "paid" && inv.status !== "cancelled" && inv.due_date && inv.due_date < targetDate
      );
      for (const inv of overdue.slice(0, 5)) {
        const title = `Follow up on overdue invoice #${inv.invoice_number}`;
        if (!existingTitles.has(title.toLowerCase())) {
          suggestions.push(
            `- [FOLLOW UP] Invoice #${inv.invoice_number} is overdue (due ${inv.due_date}, $${Number(inv.total).toFixed(2)})` +
            ` — linked to invoice #${inv.id}`
          );
        }
      }
    } catch { /* invoices not available */ }

    // 3. Low stock thread
    try {
      const allSpools = await spoolRepo.getAll();
      const lowStock = allSpools.filter(
        (s: any) => s.minimum_stock > 0 && s.quantity_on_hand <= s.minimum_stock
      );
      if (lowStock.length > 0) {
        const title = "Reorder low stock thread colors";
        if (!existingTitles.has(title.toLowerCase())) {
          const colors = lowStock.slice(0, 5).map(
            (s: any) => `${s.color_name || s.color_code || "Unknown"} (${s.quantity_on_hand} left)`
          );
          suggestions.push(
            `- [RESTOCK] ${lowStock.length} thread color(s) below minimum: ${colors.join(", ")}${lowStock.length > 5 ? ` (+${lowStock.length - 5} more)` : ""}`
          );
        }
      }
    } catch { /* thread data not available */ }

    // 4. Existing tasks already scheduled
    const existingActive = existingTasks.filter(
      (t) => t.status !== "done" && t.status !== "cancelled"
    );

    // Build the plan
    const lines: string[] = [`Task plan for ${targetDate}:\n`];

    if (existingActive.length > 0) {
      lines.push(`Already scheduled (${existingActive.length}):`);
      for (const t of existingActive) {
        lines.push(
          `- [${t.status}] ${t.title}${t.priority !== "normal" ? ` (${t.priority})` : ""}${t.assigned_to === "ai" ? " [AI]" : ""}`
        );
      }
      lines.push("");
    }

    if (suggestions.length > 0) {
      lines.push(`Suggested new tasks (${suggestions.length}):`);
      lines.push(...suggestions);
      lines.push("");
      lines.push(
        "These are suggestions based on orders, invoices, and inventory. " +
        "You can ask me to create any of these as tasks, or add them from the planner page."
      );
    }

    if (existingActive.length === 0 && suggestions.length === 0) {
      lines.push("Nothing urgent found for this date. Your schedule looks clear!");
    }

    // Overdue tasks from other dates
    const overdueCount = await taskRepo.countOverdue(targetDate);
    if (overdueCount > 0) {
      lines.push(`\nNote: You have ${overdueCount} overdue task(s) from previous dates.`);
    }

    return lines.join("\n");
  },
};

export default planDay;
