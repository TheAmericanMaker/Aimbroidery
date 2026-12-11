import type { SkillDefinition } from "./types";
import { reportRepo } from "../../repositories";

const analyzeProduction: SkillDefinition = {
  name: "analyze_production",
  description:
    "Analyze production efficiency: throughput rates, turnaround times, machine utilization, rush order impact, on-time delivery rate, and bottlenecks. Helps optimize scheduling and identify capacity issues.",
  parameters: {
    type: "object",
    properties: {
      focus: {
        type: "string",
        description:
          "What to analyze: overall summary, throughput trends, machine utilization, rush impact, or bottlenecks",
        enum: ["summary", "throughput", "machines", "rush", "bottlenecks"],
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
    let focus = String(params.focus ?? "summary");
    const range: { startDate?: string; endDate?: string } = {};
    if (params.start_date) range.startDate = String(params.start_date);
    if (params.end_date) range.endDate = String(params.end_date);

    if (!["summary", "throughput", "machines", "rush", "bottlenecks"].includes(focus)) {
      focus = "summary";
    }

    const sections: string[] = [];

    if (focus === "summary") {
      const summary = await reportRepo.getProductionSummary();
      const onTime = await reportRepo.getOnTimeRate(range);

      sections.push("Production Summary");
      sections.push(`  Completed this month: ${summary.completedThisMonth} order(s)`);
      sections.push(
        `  Average turnaround: ${Number(summary.avgTurnaroundDays).toFixed(1)} day(s)`
      );
      const totalOrders = onTime.on_time + onTime.late + onTime.no_due_date;
      sections.push(
        `  On-time delivery: ${Number(onTime.on_time_pct).toFixed(1)}% (${onTime.on_time} of ${totalOrders} orders)`
      );
      sections.push(
        "\nPresent this as a production health dashboard. Highlight areas performing well and areas needing attention."
      );
    }

    if (focus === "throughput") {
      const throughput = await reportRepo.getThroughput(range);
      if (throughput.length === 0) {
        return "No throughput data available for the selected period.";
      }
      sections.push(`Throughput by Period — ${throughput.length} period(s)`);
      for (const t of throughput) {
        sections.push(
          `  - ${t.period}: ${t.completed} completed, ${t.delivered} delivered`
        );
      }
      sections.push(
        "\nPresent this as a throughput trend. Identify peak and slow periods. Suggest staffing or scheduling adjustments for low-throughput months."
      );
    }

    if (focus === "machines") {
      const machines = await reportRepo.getMachineUtilization(range);
      if (machines.length === 0) {
        return "No machine utilization data available. Machine tracking requires completed sew-outs with machine assignments.";
      }
      sections.push(
        `Machine Utilization — ${machines.length} machine(s) with recorded sew-outs`
      );
      for (const m of machines) {
        sections.push(
          `  - ${m.machine || "Unnamed"}: ${m.order_count} order(s), ${Number(m.total_quantity).toLocaleString()} total pieces`
        );
      }
      sections.push(
        "\nPresent this as a machine utilization report. Identify overloaded or underused machines. Suggest job distribution improvements."
      );
    }

    if (focus === "rush") {
      const rush = await reportRepo.getRushAnalysis(range);
      if (rush.length === 0) {
        return "No rush order data available for the selected period.";
      }
      sections.push(`Rush Order Analysis — ${rush.length} period(s)`);
      for (const r of rush) {
        sections.push(
          `  - ${r.customer_name}: ${r.rush_count} rush / ${r.total_count} total (${Number(r.rush_pct).toFixed(1)}%)`
        );
      }
      sections.push(
        "\nPresent this as a rush order impact analysis. High rush percentages may indicate scheduling issues or an opportunity for rush pricing surcharges."
      );
    }

    if (focus === "bottlenecks") {
      const bottlenecks = await reportRepo.getBottlenecks(range);
      if (bottlenecks.length === 0) {
        return "No bottleneck data available. Bottleneck analysis requires orders with status history tracking.";
      }
      sections.push(`Production Bottlenecks — ${bottlenecks.length} status stage(s)`);
      for (const b of bottlenecks) {
        sections.push(
          `  - ${b.status}: avg ${Number(b.avg_days_in_status).toFixed(1)} day(s) (${b.order_count} order(s))`
        );
      }
      sections.push(
        "\nPresent this as a bottleneck report. Stages with long average times are where orders get stuck. Suggest process improvements for the slowest stages."
      );
    }

    return sections.join("\n") || "No production data available.";
  },
};

export default analyzeProduction;
