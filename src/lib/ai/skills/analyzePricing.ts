import type { SkillDefinition } from "./types";
import { reportRepo } from "../../repositories";

const analyzePricing: SkillDefinition = {
  name: "analyze_pricing",
  description:
    "Analyze historical pricing data to identify underpriced jobs, compare margins across similar orders, and suggest competitive pricing adjustments. Shows profit margins per order, per customer, and per month.",
  parameters: {
    type: "object",
    properties: {
      focus: {
        type: "string",
        description:
          "What to analyze: overall margins, customer profitability, monthly trends, or underpriced jobs",
        enum: ["margins", "customers", "trends", "underpriced"],
      },
      start_date: {
        type: "string",
        description: "Optional start date filter (YYYY-MM-DD)",
      },
      end_date: {
        type: "string",
        description: "Optional end date filter (YYYY-MM-DD)",
      },
    },
    required: ["focus"],
  },
  requiresDbAccess: true,

  async execute(params) {
    let focus = String(params.focus ?? "margins");
    const range: { startDate?: string; endDate?: string } = {};
    if (params.start_date) range.startDate = String(params.start_date);
    if (params.end_date) range.endDate = String(params.end_date);

    if (!["margins", "customers", "trends", "underpriced"].includes(focus)) {
      focus = "margins";
    }

    const sections: string[] = [];

    if (focus === "margins" || focus === "underpriced") {
      const margins = await reportRepo.getProfitMargins(range);
      if (margins.length === 0) {
        return "No completed orders with cost data found. Make sure orders have garment costs and thread costs recorded.";
      }

      if (focus === "underpriced") {
        // Find orders with below-average margins
        const avgMargin =
          margins.reduce((sum: number, r: any) => sum + (r.margin_pct ?? 0), 0) /
          margins.length;
        const low = margins
          .filter((r: any) => (r.margin_pct ?? 0) < avgMargin * 0.5)
          .slice(0, 15);

        sections.push(`Average profit margin: ${avgMargin.toFixed(1)}%`);
        if (low.length > 0) {
          sections.push(
            `\nUnderpriced orders (margin below ${(avgMargin * 0.5).toFixed(0)}%):`
          );
          for (const r of low) {
            sections.push(
              `  - Order #${r.order_number}: revenue $${Number(r.revenue).toFixed(2)}, cost $${Number(r.expenses).toFixed(2)}, margin ${Number(r.margin_pct).toFixed(1)}%`
            );
          }
          sections.push(
            "\nPresent this as a pricing analysis. Highlight which orders were significantly underpriced compared to average. Suggest reviewing pricing for similar future orders."
          );
        } else {
          sections.push(
            "No significantly underpriced orders found — all orders are within reasonable margin range."
          );
        }
      } else {
        sections.push(`Profit Margins — ${margins.length} completed order(s)`);
        const totalRev = margins.reduce(
          (s: number, r: any) => s + Number(r.revenue ?? 0),
          0
        );
        const totalCost = margins.reduce(
          (s: number, r: any) => s + Number(r.cost ?? 0),
          0
        );
        const overallMargin =
          totalRev > 0 ? ((totalRev - totalCost) / totalRev) * 100 : 0;
        sections.push(
          `Total revenue: $${totalRev.toFixed(2)} | Total cost: $${totalCost.toFixed(2)} | Overall margin: ${overallMargin.toFixed(1)}%`
        );

        const top5 = margins.slice(0, 10);
        sections.push("\nTop orders by revenue:");
        for (const r of top5) {
          sections.push(
            `  - #${r.order_number}: $${Number(r.revenue).toFixed(2)} revenue, ${Number(r.margin_pct).toFixed(1)}% margin`
          );
        }
      }
    }

    if (focus === "customers") {
      const custProfit = await reportRepo.getProfitByCustomer(range);
      if (custProfit.length === 0) {
        return "No customer profitability data found.";
      }
      sections.push(`Customer Profitability — ${custProfit.length} customer(s)`);
      for (const c of custProfit.slice(0, 15)) {
        sections.push(
          `  - ${c.customer_name}: $${Number(c.revenue).toFixed(2)} revenue, $${Number(c.profit).toFixed(2)} profit (${Number(c.margin_pct).toFixed(1)}% margin), ${c.order_count} order(s)`
        );
      }
      sections.push(
        "\nPresent this as a customer value report. Highlight the most and least profitable customers. Note customers with high revenue but low margins as pricing optimization targets."
      );
    }

    if (focus === "trends") {
      const monthly = await reportRepo.getProfitByMonth(range);
      if (monthly.length === 0) {
        return "No monthly profit data found.";
      }
      sections.push(`Monthly Profit Trends — ${monthly.length} month(s)`);
      for (const m of monthly) {
        sections.push(
          `  - ${m.period}: $${Number(m.revenue).toFixed(2)} revenue, ${Number(m.margin_pct).toFixed(1)}% margin`
        );
      }
      sections.push(
        "\nPresent this as a trend analysis. Identify months with unusually low margins and suggest reviewing pricing for those periods."
      );
    }

    return sections.join("\n") || "No pricing data available.";
  },
};

export default analyzePricing;
