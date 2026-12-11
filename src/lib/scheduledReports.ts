import { exists, mkdir, writeFile, BaseDirectory } from "@tauri-apps/plugin-fs";
import { query, execute } from "./database";
import { reportRepo } from "./repositories";
import { exportPdf, type ExportData } from "./reportExport";

const REPORTS_DIR = "reports";

/**
 * Check if a scheduled monthly PDF report is due and generate it.
 * Called once on app startup, same pattern as checkAutoBackup().
 */
export async function checkScheduledReport(): Promise<void> {
  const rows = await query<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'report_schedule'"
  );
  const schedule = rows[0]?.value || "off";
  if (schedule === "off") return;

  const lastRows = await query<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'last_report_time'"
  );
  const lastTime = lastRows[0]?.value || null;

  const now = new Date();
  if (lastTime) {
    const lastDate = new Date(lastTime);
    // Only generate if we've crossed a month boundary
    if (lastDate.getFullYear() === now.getFullYear() && lastDate.getMonth() === now.getMonth()) {
      return; // Already generated this month
    }
  }

  await generateMonthlyReport();

  await execute(
    "INSERT INTO settings (key, value) VALUES ('last_report_time', $1) ON CONFLICT(key) DO UPDATE SET value = $1",
    [now.toISOString()]
  );
}

async function generateMonthlyReport(): Promise<void> {
  // Determine previous calendar month
  const now = new Date();
  const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastDay = new Date(now.getFullYear(), now.getMonth(), 0);
  const startDate = prevMonth.toISOString().slice(0, 10);
  const endDate = lastDay.toISOString().slice(0, 10);
  const range = { startDate, endDate };
  const monthLabel = `${prevMonth.getFullYear()}-${String(prevMonth.getMonth() + 1).padStart(2, "0")}`;

  // Fetch overview data
  const [stats, revenue, topCustomers, topDesigns] = await Promise.all([
    reportRepo.getSummaryStats(range),
    reportRepo.getRevenue("month", range),
    reportRepo.getTopCustomers(10, range),
    reportRepo.getTopDesigns(10, range),
  ]);

  // Build a combined overview export
  const rows: Record<string, unknown>[] = [];

  // Revenue section
  for (const r of revenue) {
    rows.push({ section: "Revenue", item: r.period, value: `$${r.revenue.toFixed(2)}`, detail: `${r.count} invoices` });
  }
  // Top customers
  for (const c of topCustomers) {
    rows.push({ section: "Top Customers", item: c.customer_name, value: `$${c.total_revenue.toFixed(2)}`, detail: `${c.order_count} orders` });
  }
  // Top designs
  for (const d of topDesigns) {
    rows.push({ section: "Top Designs", item: d.design_name, value: `${d.order_count} orders`, detail: "" });
  }

  const data: ExportData = {
    name: `monthly_summary_${monthLabel}`,
    title: `Monthly Summary — ${monthLabel}`,
    headers: ["section", "item", "value", "detail"],
    headerLabels: ["Section", "Item", "Value", "Detail"],
    rows,
    summaryCards: [
      { label: "Total Invoiced", value: `$${stats.totalRevenue.toFixed(2)}` },
      { label: "Collected", value: `$${stats.totalPaid.toFixed(2)}` },
      { label: "Outstanding", value: `$${stats.totalOutstanding.toFixed(2)}` },
      { label: "Orders", value: String(stats.orderCount) },
      { label: "Avg Order Value", value: `$${stats.avgOrderValue.toFixed(2)}` },
    ],
    dateRange: `${startDate} to ${endDate}`,
  };

  const pdf = exportPdf(data);

  // Ensure reports directory exists
  const dirExists = await exists(REPORTS_DIR, { baseDir: BaseDirectory.AppData });
  if (!dirExists) {
    await mkdir(REPORTS_DIR, { baseDir: BaseDirectory.AppData, recursive: true });
  }

  await writeFile(`${REPORTS_DIR}/monthly_summary_${monthLabel}.pdf`, pdf, {
    baseDir: BaseDirectory.AppData,
  });
}
