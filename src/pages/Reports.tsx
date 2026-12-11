import { useEffect, useState, useCallback, useRef } from "react";
import { TrendingUp, Users, Palette, Download, Printer, DollarSign, Clock, BarChart3, ChevronDown } from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { writeFile, BaseDirectory } from "@tauri-apps/plugin-fs";
import { reportRepo } from "../lib/repositories";
import { debugLog } from "../lib/debugLogger";
import type {
  RevenueRow, CustomerRow, DesignRow, SummaryStats,
  ProfitRow, AgingRow, AgingSummary, TaxRow, DesignPopularityRow,
  ProfitCustomerRow, ProfitMonthRow,
} from "../lib/repositories/reportRepository";


import { exportCsv, exportExcel, exportPdf, type ExportData } from "../lib/reportExport";

type Period = "month" | "quarter" | "year";
type ReportTab = "overview" | "profit" | "aging" | "tax" | "designs";
type ProfitView = "order" | "customer" | "month";
type ExportFormat = "csv" | "xlsx" | "pdf";

const tabs: { key: ReportTab; label: string; icon: React.ReactNode }[] = [
  { key: "overview", label: "Overview", icon: <TrendingUp size={14} /> },
  { key: "profit", label: "Profit Margins", icon: <DollarSign size={14} /> },
  { key: "aging", label: "Aging Receivables", icon: <Clock size={14} /> },
  { key: "tax", label: "Tax Summary", icon: <BarChart3 size={14} /> },
  { key: "designs", label: "Design Popularity", icon: <Palette size={14} /> },
];

const presets = [
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
  { label: "This year", days: -1 },
  { label: "Last year", days: -2 },
  { label: "All time", days: 0 },
];

function dateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function Reports() {
  const [activeTab, setActiveTab] = useState<ReportTab>("overview");
  const [period, setPeriod] = useState<Period>("month");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [exporting, setExporting] = useState(false);

  // Overview data
  const [revenue, setRevenue] = useState<RevenueRow[]>([]);
  const [topCustomers, setTopCustomers] = useState<CustomerRow[]>([]);
  const [topDesigns, setTopDesigns] = useState<DesignRow[]>([]);
  const [stats, setStats] = useState<SummaryStats>({
    totalRevenue: 0, totalPaid: 0, totalOutstanding: 0, invoiceCount: 0, orderCount: 0, avgOrderValue: 0,
  });

  // New report data
  const [profitRows, setProfitRows] = useState<ProfitRow[]>([]);
  const [agingRows, setAgingRows] = useState<AgingRow[]>([]);
  const [agingSummary, setAgingSummary] = useState<AgingSummary>({ current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 });
  const [taxRows, setTaxRows] = useState<TaxRow[]>([]);
  const [designPopRows, setDesignPopRows] = useState<DesignPopularityRow[]>([]);

  // Profit sub-views
  const [profitView, setProfitView] = useState<ProfitView>("order");
  const [profitCustomerRows, setProfitCustomerRows] = useState<ProfitCustomerRow[]>([]);
  const [profitMonthRows, setProfitMonthRows] = useState<ProfitMonthRow[]>([]);

  // Export dropdown
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  const range = { startDate: startDate || null, endDate: endDate || null };

  const loadOverview = useCallback(async () => {
    const [s, r, c, d] = await Promise.all([
      reportRepo.getSummaryStats(range),
      reportRepo.getRevenue(period, range),
      reportRepo.getTopCustomers(10, range),
      reportRepo.getTopDesigns(10, range),
    ]);
    setStats(s);
    setRevenue(r.reverse());
    setTopCustomers(c);
    setTopDesigns(d);
  }, [period, startDate, endDate]);

  const loadProfit = useCallback(async () => {
    const [orders, customers, months] = await Promise.all([
      reportRepo.getProfitMargins(range),
      reportRepo.getProfitByCustomer(range),
      reportRepo.getProfitByMonth(range),
    ]);
    setProfitRows(orders);
    setProfitCustomerRows(customers);
    setProfitMonthRows(months.reverse());
  }, [startDate, endDate]);

  const loadAging = useCallback(async () => {
    const [rows, summary] = await Promise.all([
      reportRepo.getAgingReceivables(),
      reportRepo.getAgingSummary(),
    ]);
    setAgingRows(rows);
    setAgingSummary(summary);
  }, []);

  const loadTax = useCallback(async () => {
    setTaxRows(await reportRepo.getTaxSummary(range));
  }, [startDate, endDate]);

  const loadDesigns = useCallback(async () => {
    setDesignPopRows(await reportRepo.getDesignPopularity(range));
  }, [startDate, endDate]);

  useEffect(() => {
    switch (activeTab) {
      case "overview": loadOverview(); break;
      case "profit": loadProfit(); break;
      case "aging": loadAging(); break;
      case "tax": loadTax(); break;
      case "designs": loadDesigns(); break;
    }
  }, [activeTab, loadOverview, loadProfit, loadAging, loadTax, loadDesigns]);

  function applyPreset(days: number) {
    if (days === 0) { setStartDate(""); setEndDate(""); return; }
    const now = new Date();
    if (days === -1) {
      setStartDate(`${now.getFullYear()}-01-01`);
      setEndDate(dateStr(now));
    } else if (days === -2) {
      setStartDate(`${now.getFullYear() - 1}-01-01`);
      setEndDate(`${now.getFullYear() - 1}-12-31`);
    } else {
      const start = new Date();
      start.setDate(start.getDate() - days);
      setStartDate(dateStr(start));
      setEndDate(dateStr(now));
    }
  }

  // Close export menu on click outside
  useEffect(() => {
    if (!exportMenuOpen) return;
    function onClickOutside(e: MouseEvent) {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) setExportMenuOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [exportMenuOpen]);

  // --- Export ---
  function getExportData(): ExportData | null {
    const dateRangeLabel = startDate || endDate
      ? `${startDate || "..."} to ${endDate || "..."}`
      : "All time";

    switch (activeTab) {
      case "overview":
        return {
          name: "overview_revenue",
          title: "Revenue Overview",
          headers: ["period", "revenue", "count"],
          headerLabels: ["Period", "Revenue", "Invoices"],
          rows: revenue as unknown as Record<string, unknown>[],
          summaryCards: [
            { label: "Total Invoiced", value: `$${stats.totalRevenue.toFixed(2)}` },
            { label: "Collected", value: `$${stats.totalPaid.toFixed(2)}` },
            { label: "Outstanding", value: `$${stats.totalOutstanding.toFixed(2)}` },
            { label: "Avg Order Value", value: `$${stats.avgOrderValue.toFixed(2)}` },
          ],
          dateRange: dateRangeLabel,
        };
      case "profit":
        if (profitView === "customer") {
          return {
            name: "profit_by_customer",
            title: "Profit Margins by Customer",
            headers: ["customer_name", "order_count", "revenue", "expenses", "profit", "margin_pct"],
            headerLabels: ["Customer", "Orders", "Revenue", "Expenses", "Profit", "Margin %"],
            rows: profitCustomerRows as unknown as Record<string, unknown>[],
            summaryCards: [
              { label: "Total Revenue", value: `$${profitSummary.totalRevenue.toFixed(2)}` },
              { label: "Total Expenses", value: `$${profitSummary.totalExpenses.toFixed(2)}` },
              { label: "Net Profit", value: `$${profitSummary.totalProfit.toFixed(2)}` },
              { label: "Avg Margin", value: `${profitSummary.avgMargin.toFixed(1)}%` },
            ],
            dateRange: dateRangeLabel,
          };
        }
        if (profitView === "month") {
          return {
            name: "profit_by_month",
            title: "Profit Margins by Month",
            headers: ["period", "revenue", "expenses", "profit", "margin_pct"],
            headerLabels: ["Period", "Revenue", "Expenses", "Profit", "Margin %"],
            rows: profitMonthRows as unknown as Record<string, unknown>[],
            summaryCards: [
              { label: "Total Revenue", value: `$${profitSummary.totalRevenue.toFixed(2)}` },
              { label: "Total Expenses", value: `$${profitSummary.totalExpenses.toFixed(2)}` },
              { label: "Net Profit", value: `$${profitSummary.totalProfit.toFixed(2)}` },
              { label: "Avg Margin", value: `${profitSummary.avgMargin.toFixed(1)}%` },
            ],
            dateRange: dateRangeLabel,
          };
        }
        return {
          name: "profit_margins",
          title: "Profit Margins by Order",
          headers: ["order_number", "customer_name", "revenue", "expenses", "profit", "margin_pct"],
          headerLabels: ["Order", "Customer", "Revenue", "Expenses", "Profit", "Margin %"],
          rows: profitRows as unknown as Record<string, unknown>[],
          summaryCards: [
            { label: "Total Revenue", value: `$${profitSummary.totalRevenue.toFixed(2)}` },
            { label: "Total Expenses", value: `$${profitSummary.totalExpenses.toFixed(2)}` },
            { label: "Net Profit", value: `$${profitSummary.totalProfit.toFixed(2)}` },
            { label: "Avg Margin", value: `${profitSummary.avgMargin.toFixed(1)}%` },
          ],
          dateRange: dateRangeLabel,
        };
      case "aging":
        return {
          name: "aging_receivables",
          title: "Aging Receivables",
          headers: ["invoice_number", "customer_name", "total", "issue_date", "due_date", "days_overdue", "bucket"],
          headerLabels: ["Invoice", "Customer", "Amount", "Issued", "Due", "Days Overdue", "Bucket"],
          rows: agingRows as unknown as Record<string, unknown>[],
          summaryCards: [
            { label: "Current", value: `$${agingSummary.current.toFixed(2)}` },
            { label: "1-30 Days", value: `$${agingSummary.d1_30.toFixed(2)}` },
            { label: "31-60 Days", value: `$${agingSummary.d31_60.toFixed(2)}` },
            { label: "61-90 Days", value: `$${agingSummary.d61_90.toFixed(2)}` },
            { label: "90+ Days", value: `$${agingSummary.d90_plus.toFixed(2)}` },
            { label: "Total Outstanding", value: `$${agingSummary.total.toFixed(2)}` },
          ],
          dateRange: dateRangeLabel,
        };
      case "tax":
        return {
          name: "tax_summary",
          title: "Tax Summary",
          headers: ["period", "taxable_revenue", "tax_collected", "invoice_count"],
          headerLabels: ["Period", "Taxable Revenue", "Tax Collected", "Invoices"],
          rows: taxRows as unknown as Record<string, unknown>[],
          summaryCards: [
            { label: "Total Taxable Revenue", value: `$${taxTotals.totalTaxable.toFixed(2)}` },
            { label: "Total Tax Collected", value: `$${taxTotals.totalTax.toFixed(2)}` },
          ],
          dateRange: dateRangeLabel,
        };
      case "designs":
        return {
          name: "design_popularity",
          title: "Design Popularity",
          headers: ["design_name", "order_count", "customer_count", "total_quantity", "total_revenue"],
          headerLabels: ["Design", "Orders", "Customers", "Qty Stitched", "Revenue"],
          rows: designPopRows as unknown as Record<string, unknown>[],
          dateRange: dateRangeLabel,
        };
      default:
        return null;
    }
  }

  async function handleExport(format: ExportFormat) {
    const data = getExportData();
    if (!data || data.rows.length === 0) return;
    setExporting(true);
    setExportMenuOpen(false);
    try {
      const today = dateStr(new Date());
      const ext = format === "xlsx" ? "xlsx" : format === "pdf" ? "pdf" : "csv";
      const filterName = format === "xlsx" ? "Excel" : format === "pdf" ? "PDF" : "CSV";
      const defaultName = `aimbroidery_report_${data.name}_${today}.${ext}`;
      const dest = await save({ defaultPath: defaultName, filters: [{ name: filterName, extensions: [ext] }] });
      if (!dest) return;

      let content: Uint8Array;
      if (format === "xlsx") {
        content = exportExcel(data);
      } else if (format === "pdf") {
        content = exportPdf(data);
      } else {
        content = new TextEncoder().encode(exportCsv(data));
      }

      const dir = await appDataDir();
      const tmp = await join(dir, `tmp_report_export.${ext}`);
      await writeFile(tmp, content, { baseDir: BaseDirectory.AppData });
      await invoke("copy_file_to", { source: tmp, destination: dest });
    } catch (e) {
      debugLog.system("ERROR", "Report export failed", { error: String(e) });
    } finally {
      setExporting(false);
    }
  }

  const maxRevenue = Math.max(...revenue.map((r) => r.revenue), 1);

  // Profit summary
  const profitSummary = profitRows.length > 0 ? {
    totalRevenue: profitRows.reduce((s, r) => s + r.revenue, 0),
    totalExpenses: profitRows.reduce((s, r) => s + r.expenses, 0),
    totalProfit: profitRows.reduce((s, r) => s + r.profit, 0),
    avgMargin: profitRows.reduce((s, r) => s + r.margin_pct, 0) / profitRows.length,
  } : { totalRevenue: 0, totalExpenses: 0, totalProfit: 0, avgMargin: 0 };

  // Tax summary totals
  const taxTotals = taxRows.length > 0 ? {
    totalTaxable: taxRows.reduce((s, r) => s + r.taxable_revenue, 0),
    totalTax: taxRows.reduce((s, r) => s + r.tax_collected, 0),
  } : { totalTaxable: 0, totalTax: 0 };

  const maxTax = Math.max(...taxRows.map((r) => r.tax_collected), 1);

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-6 print:mb-2">
        <h1 className="text-2xl font-bold">Reports</h1>
        <div className="flex gap-2 print:hidden">
          <div className="relative" ref={exportRef}>
            <button
              onClick={() => setExportMenuOpen(!exportMenuOpen)}
              disabled={exporting}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border border-border hover:bg-surface-alt disabled:opacity-50 cursor-pointer"
            >
              <Download size={14} /> Export <ChevronDown size={12} />
            </button>
            {exportMenuOpen && (
              <div className="absolute right-0 top-full mt-1 bg-surface border border-border rounded-lg shadow-lg z-10 min-w-[140px]">
                <button onClick={() => handleExport("csv")} className="w-full text-left px-4 py-2 text-sm hover:bg-surface-alt cursor-pointer rounded-t-lg">
                  CSV (.csv)
                </button>
                <button onClick={() => handleExport("xlsx")} className="w-full text-left px-4 py-2 text-sm hover:bg-surface-alt cursor-pointer border-t border-border">
                  Excel (.xlsx)
                </button>
                <button onClick={() => handleExport("pdf")} className="w-full text-left px-4 py-2 text-sm hover:bg-surface-alt cursor-pointer border-t border-border rounded-b-lg">
                  PDF (.pdf)
                </button>
              </div>
            )}
          </div>
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border border-border hover:bg-surface-alt cursor-pointer"
          >
            <Printer size={14} /> Print
          </button>
        </div>
      </div>


      {/* Tab bar */}
      <div className="flex gap-1 mb-4 overflow-x-auto print:hidden">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key)}
            className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border whitespace-nowrap cursor-pointer ${
              activeTab === t.key ? "bg-primary text-white border-primary" : "border-border hover:bg-surface-alt"
            }`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {/* Date range controls */}
      <div className="flex flex-wrap items-center gap-2 mb-6 print:hidden">
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="px-2 py-1 text-sm rounded-lg border border-border bg-surface"
        />
        <span className="text-text-muted text-sm">to</span>
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="px-2 py-1 text-sm rounded-lg border border-border bg-surface"
        />
        <div className="flex gap-1 ml-2">
          {presets.map((p) => (
            <button
              key={p.label}
              onClick={() => applyPreset(p.days)}
              className="text-xs px-2 py-1 rounded-lg border border-border hover:bg-surface-alt cursor-pointer"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Print header (hidden on screen) */}
      <div className="hidden print:block mb-4">
        <p className="text-sm text-text-muted">
          {tabs.find((t) => t.key === activeTab)?.label}
          {startDate || endDate ? ` — ${startDate || "..."} to ${endDate || "..."}` : " — All time"}
        </p>
      </div>

      {/* === OVERVIEW TAB === */}
      {activeTab === "overview" && (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Total Invoiced</div>
              <div className="text-xl font-bold">${stats.totalRevenue.toFixed(2)}</div>
              <div className="text-xs text-text-muted">{stats.invoiceCount} invoices</div>
            </div>
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Collected</div>
              <div className="text-xl font-bold text-success">${stats.totalPaid.toFixed(2)}</div>
            </div>
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Outstanding</div>
              <div className="text-xl font-bold text-warning">${stats.totalOutstanding.toFixed(2)}</div>
            </div>
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Avg Order Value</div>
              <div className="text-xl font-bold">${stats.avgOrderValue.toFixed(2)}</div>
              <div className="text-xs text-text-muted">{stats.orderCount} orders</div>
            </div>
          </div>

          {/* Revenue chart */}
          <div className="bg-surface rounded-lg border border-border p-6 mb-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold flex items-center gap-2">
                <TrendingUp size={16} /> Revenue by Period
              </h2>
              <div className="flex gap-1 print:hidden">
                {(["month", "quarter", "year"] as Period[]).map((p) => (
                  <button key={p} onClick={() => setPeriod(p)}
                    className={`text-xs px-3 py-1 rounded-lg border cursor-pointer ${
                      period === p ? "bg-primary text-white border-primary" : "border-border hover:bg-surface-alt"
                    }`}>
                    {p}
                  </button>
                ))}
              </div>
            </div>

            {revenue.length === 0 ? (
              <p className="text-center text-text-muted py-8 text-sm">No revenue data yet. Create and send some invoices to see trends.</p>
            ) : (
              <div className="space-y-2">
                {revenue.map((r) => (
                  <div key={r.period} className="flex items-center gap-3">
                    <div className="w-24 text-xs text-text-muted text-right shrink-0">{r.period}</div>
                    <div className="flex-1 bg-surface-alt rounded-full h-6 overflow-hidden">
                      <div
                        className="bg-primary h-full rounded-full flex items-center justify-end px-2"
                        style={{ width: `${Math.max((r.revenue / maxRevenue) * 100, 8)}%` }}
                      >
                        <span className="text-xs text-white font-medium whitespace-nowrap">${r.revenue.toFixed(0)}</span>
                      </div>
                    </div>
                    <div className="w-16 text-xs text-text-muted shrink-0">{r.count} inv</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-6">
            {/* Top customers */}
            <div className="bg-surface rounded-lg border border-border">
              <div className="px-4 py-3 border-b border-border">
                <h2 className="font-semibold flex items-center gap-2">
                  <Users size={16} /> Top Customers
                </h2>
              </div>
              {topCustomers.length === 0 ? (
                <p className="px-4 py-8 text-center text-text-muted text-sm">No customer data yet</p>
              ) : (
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-xs text-text-muted uppercase tracking-wide">
                      <th className="px-4 py-2">Customer</th>
                      <th className="px-4 py-2 text-center">Orders</th>
                      <th className="px-4 py-2 text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topCustomers.map((c) => (
                      <tr key={c.customer_id} className="border-t border-border">
                        <td className="px-4 py-2 text-sm">{c.customer_name}</td>
                        <td className="px-4 py-2 text-sm text-center">{c.order_count}</td>
                        <td className="px-4 py-2 text-sm text-right font-medium">${c.total_revenue.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Top designs */}
            <div className="bg-surface rounded-lg border border-border">
              <div className="px-4 py-3 border-b border-border">
                <h2 className="font-semibold flex items-center gap-2">
                  <Palette size={16} /> Most Used Designs
                </h2>
              </div>
              {topDesigns.length === 0 ? (
                <p className="px-4 py-8 text-center text-text-muted text-sm">No design data yet</p>
              ) : (
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-xs text-text-muted uppercase tracking-wide">
                      <th className="px-4 py-2">Design</th>
                      <th className="px-4 py-2 text-right">Orders</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topDesigns.map((d) => (
                      <tr key={d.design_id} className="border-t border-border">
                        <td className="px-4 py-2 text-sm">{d.design_name}</td>
                        <td className="px-4 py-2 text-sm text-right font-medium">{d.order_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}

      {/* === PROFIT MARGINS TAB === */}
      {activeTab === "profit" && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Total Revenue</div>
              <div className="text-xl font-bold">${profitSummary.totalRevenue.toFixed(2)}</div>
            </div>
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Total Expenses</div>
              <div className="text-xl font-bold text-danger">${profitSummary.totalExpenses.toFixed(2)}</div>
            </div>
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Net Profit</div>
              <div className={`text-xl font-bold ${profitSummary.totalProfit >= 0 ? "text-success" : "text-danger"}`}>
                ${profitSummary.totalProfit.toFixed(2)}
              </div>
            </div>
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Avg Margin</div>
              <div className={`text-xl font-bold ${profitSummary.avgMargin >= 0 ? "text-success" : "text-danger"}`}>
                {profitSummary.avgMargin.toFixed(1)}%
              </div>
            </div>
          </div>

          <div className="bg-surface rounded-lg border border-border">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <h2 className="font-semibold flex items-center gap-2">
                <DollarSign size={16} /> Profit Margins
              </h2>
              <div className="flex gap-1 print:hidden">
                {([["order", "By Order"], ["customer", "By Customer"], ["month", "By Month"]] as [ProfitView, string][]).map(([v, label]) => (
                  <button key={v} onClick={() => setProfitView(v)}
                    className={`text-xs px-3 py-1 rounded-lg border cursor-pointer ${
                      profitView === v ? "bg-primary text-white border-primary" : "border-border hover:bg-surface-alt"
                    }`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* By Order */}
            {profitView === "order" && (profitRows.length === 0 ? (
              <p className="px-4 py-8 text-center text-text-muted text-sm">No order data yet</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-xs text-text-muted uppercase tracking-wide">
                      <th className="px-4 py-2">Order</th>
                      <th className="px-4 py-2">Customer</th>
                      <th className="px-4 py-2 text-right">Revenue</th>
                      <th className="px-4 py-2 text-right">Expenses</th>
                      <th className="px-4 py-2 text-right">Profit</th>
                      <th className="px-4 py-2 text-right">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {profitRows.map((r) => (
                      <tr key={r.order_id} className="border-t border-border">
                        <td className="px-4 py-2 text-sm font-mono">{r.order_number}</td>
                        <td className="px-4 py-2 text-sm">{r.customer_name}</td>
                        <td className="px-4 py-2 text-sm text-right">${r.revenue.toFixed(2)}</td>
                        <td className="px-4 py-2 text-sm text-right">${r.expenses.toFixed(2)}</td>
                        <td className={`px-4 py-2 text-sm text-right font-medium ${r.profit >= 0 ? "text-success" : "text-danger"}`}>
                          ${r.profit.toFixed(2)}
                        </td>
                        <td className={`px-4 py-2 text-sm text-right font-medium ${r.margin_pct >= 0 ? "text-success" : "text-danger"}`}>
                          {r.margin_pct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

            {/* By Customer */}
            {profitView === "customer" && (profitCustomerRows.length === 0 ? (
              <p className="px-4 py-8 text-center text-text-muted text-sm">No customer data yet</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-xs text-text-muted uppercase tracking-wide">
                      <th className="px-4 py-2">Customer</th>
                      <th className="px-4 py-2 text-center">Orders</th>
                      <th className="px-4 py-2 text-right">Revenue</th>
                      <th className="px-4 py-2 text-right">Expenses</th>
                      <th className="px-4 py-2 text-right">Profit</th>
                      <th className="px-4 py-2 text-right">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {profitCustomerRows.map((r) => (
                      <tr key={r.customer_id} className="border-t border-border">
                        <td className="px-4 py-2 text-sm">{r.customer_name}</td>
                        <td className="px-4 py-2 text-sm text-center">{r.order_count}</td>
                        <td className="px-4 py-2 text-sm text-right">${r.revenue.toFixed(2)}</td>
                        <td className="px-4 py-2 text-sm text-right">${r.expenses.toFixed(2)}</td>
                        <td className={`px-4 py-2 text-sm text-right font-medium ${r.profit >= 0 ? "text-success" : "text-danger"}`}>
                          ${r.profit.toFixed(2)}
                        </td>
                        <td className={`px-4 py-2 text-sm text-right font-medium ${r.margin_pct >= 0 ? "text-success" : "text-danger"}`}>
                          {r.margin_pct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

            {/* By Month */}
            {profitView === "month" && (profitMonthRows.length === 0 ? (
              <p className="px-4 py-8 text-center text-text-muted text-sm">No monthly data yet</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-xs text-text-muted uppercase tracking-wide">
                      <th className="px-4 py-2">Month</th>
                      <th className="px-4 py-2 text-right">Revenue</th>
                      <th className="px-4 py-2 text-right">Expenses</th>
                      <th className="px-4 py-2 text-right">Profit</th>
                      <th className="px-4 py-2 text-right">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {profitMonthRows.map((r) => (
                      <tr key={r.period} className="border-t border-border">
                        <td className="px-4 py-2 text-sm font-mono">{r.period}</td>
                        <td className="px-4 py-2 text-sm text-right">${r.revenue.toFixed(2)}</td>
                        <td className="px-4 py-2 text-sm text-right">${r.expenses.toFixed(2)}</td>
                        <td className={`px-4 py-2 text-sm text-right font-medium ${r.profit >= 0 ? "text-success" : "text-danger"}`}>
                          ${r.profit.toFixed(2)}
                        </td>
                        <td className={`px-4 py-2 text-sm text-right font-medium ${r.margin_pct >= 0 ? "text-success" : "text-danger"}`}>
                          {r.margin_pct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </>
      )}

      {/* === AGING RECEIVABLES TAB === */}
      {activeTab === "aging" && (
        <>
          {/* Bucket summary bar */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 mb-6">
            {[
              { label: "Current", value: agingSummary.current, color: "text-success" },
              { label: "1-30 days", value: agingSummary.d1_30, color: "text-warning" },
              { label: "31-60 days", value: agingSummary.d31_60, color: "text-warning" },
              { label: "61-90 days", value: agingSummary.d61_90, color: "text-danger" },
              { label: "90+ days", value: agingSummary.d90_plus, color: "text-danger" },
              { label: "Total", value: agingSummary.total, color: "" },
            ].map((b) => (
              <div key={b.label} className="bg-surface rounded-lg border border-border p-3">
                <div className="text-xs text-text-muted uppercase tracking-wide mb-1">{b.label}</div>
                <div className={`text-lg font-bold ${b.color}`}>${b.value.toFixed(2)}</div>
              </div>
            ))}
          </div>

          <div className="bg-surface rounded-lg border border-border">
            <div className="px-4 py-3 border-b border-border">
              <h2 className="font-semibold flex items-center gap-2">
                <Clock size={16} /> Outstanding Invoices
              </h2>
            </div>
            {agingRows.length === 0 ? (
              <p className="px-4 py-8 text-center text-text-muted text-sm">No outstanding invoices</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-xs text-text-muted uppercase tracking-wide">
                      <th className="px-4 py-2">Invoice</th>
                      <th className="px-4 py-2">Customer</th>
                      <th className="px-4 py-2 text-right">Amount</th>
                      <th className="px-4 py-2">Issued</th>
                      <th className="px-4 py-2">Due</th>
                      <th className="px-4 py-2 text-right">Days Overdue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agingRows.map((r) => {
                      const rowColor = r.bucket === "current" ? "" :
                        r.bucket === "1_30" ? "bg-warning/5" :
                        r.bucket === "31_60" ? "bg-warning/10" :
                        "bg-danger/10";
                      return (
                        <tr key={r.invoice_id} className={`border-t border-border ${rowColor}`}>
                          <td className="px-4 py-2 text-sm font-mono">{r.invoice_number}</td>
                          <td className="px-4 py-2 text-sm">{r.customer_name}</td>
                          <td className="px-4 py-2 text-sm text-right font-medium">${r.total.toFixed(2)}</td>
                          <td className="px-4 py-2 text-sm text-text-muted">{r.issue_date}</td>
                          <td className="px-4 py-2 text-sm text-text-muted">{r.due_date}</td>
                          <td className={`px-4 py-2 text-sm text-right font-medium ${
                            r.days_overdue > 60 ? "text-danger" : r.days_overdue > 0 ? "text-warning" : "text-success"
                          }`}>
                            {r.days_overdue > 0 ? r.days_overdue : "Not yet due"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* === TAX SUMMARY TAB === */}
      {activeTab === "tax" && (
        <>
          <div className="grid grid-cols-2 gap-4 mb-6">
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Total Taxable Revenue</div>
              <div className="text-xl font-bold">${taxTotals.totalTaxable.toFixed(2)}</div>
            </div>
            <div className="bg-surface rounded-lg border border-border p-4">
              <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Total Tax Collected</div>
              <div className="text-xl font-bold">${taxTotals.totalTax.toFixed(2)}</div>
            </div>
          </div>

          <div className="bg-surface rounded-lg border border-border p-6">
            <h2 className="font-semibold flex items-center gap-2 mb-4">
              <BarChart3 size={16} /> Tax by Month
            </h2>
            {taxRows.length === 0 ? (
              <p className="text-center text-text-muted py-8 text-sm">No tax data yet</p>
            ) : (
              <div className="space-y-2">
                {[...taxRows].reverse().map((r) => (
                  <div key={r.period} className="flex items-center gap-3">
                    <div className="w-24 text-xs text-text-muted text-right shrink-0">{r.period}</div>
                    <div className="flex-1 bg-surface-alt rounded-full h-6 overflow-hidden">
                      <div
                        className="bg-primary h-full rounded-full flex items-center justify-end px-2"
                        style={{ width: `${Math.max((r.tax_collected / maxTax) * 100, 8)}%` }}
                      >
                        <span className="text-xs text-white font-medium whitespace-nowrap">${r.tax_collected.toFixed(2)}</span>
                      </div>
                    </div>
                    <div className="w-20 text-xs text-text-muted shrink-0">{r.invoice_count} inv</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* === DESIGN POPULARITY TAB === */}
      {activeTab === "designs" && (
        <div className="bg-surface rounded-lg border border-border">
          <div className="px-4 py-3 border-b border-border">
            <h2 className="font-semibold flex items-center gap-2">
              <Palette size={16} /> Design Popularity
            </h2>
          </div>
          {designPopRows.length === 0 ? (
            <p className="px-4 py-8 text-center text-text-muted text-sm">No design data yet</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="text-left text-xs text-text-muted uppercase tracking-wide">
                    <th className="px-4 py-2">Design</th>
                    <th className="px-4 py-2 text-center">Orders</th>
                    <th className="px-4 py-2 text-center">Customers</th>
                    <th className="px-4 py-2 text-right">Qty Stitched</th>
                    <th className="px-4 py-2 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {designPopRows.map((r) => (
                    <tr key={r.design_id} className="border-t border-border">
                      <td className="px-4 py-2 text-sm">{r.design_name}</td>
                      <td className="px-4 py-2 text-sm text-center">{r.order_count}</td>
                      <td className="px-4 py-2 text-sm text-center">{r.customer_count}</td>
                      <td className="px-4 py-2 text-sm text-right">{r.total_quantity}</td>
                      <td className="px-4 py-2 text-sm text-right font-medium">${r.total_revenue.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

    </div>
  );
}
