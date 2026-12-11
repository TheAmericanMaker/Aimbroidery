import { useEffect, useState, useRef } from "react";
import { BarChart3, Clock, Zap, CheckCircle, TrendingUp, AlertTriangle, Cpu, Target, Download, Printer, ChevronDown } from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { writeFile, BaseDirectory } from "@tauri-apps/plugin-fs";
import SharedEmptyState from "../components/EmptyState";
import { reportRepo } from "../lib/repositories";
import { debugLog } from "../lib/debugLogger";
import { exportCsv, exportExcel, exportPdf, type ExportData } from "../lib/reportExport";
import type {
  ThroughputRow, TurnaroundRow, MachineUtilRow, RushAnalysisRow,
  OnTimeRow, BottleneckRow,
} from "../lib/repositories/reportRepository";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend,
} from "recharts";

const STATUS_LABELS: Record<string, string> = {
  quote: "Quote",
  approved: "Approved",
  in_production: "In Production",
  completed: "Completed",
  delivered: "Delivered",
};

const CHART_COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899"];

type Tab = "throughput" | "turnaround" | "machines" | "rush" | "ontime" | "bottlenecks";

export function ProductionAnalytics() {
  const [tab, setTab] = useState<Tab>("throughput");
  const [range, setRange] = useState({ startDate: null as string | null, endDate: null as string | null });
  const [preset, setPreset] = useState<string>("all");

  // Data states
  const [throughput, setThroughput] = useState<ThroughputRow[]>([]);
  const [turnaround, setTurnaround] = useState<TurnaroundRow[]>([]);
  const [machines, setMachines] = useState<MachineUtilRow[]>([]);
  const [rush, setRush] = useState<RushAnalysisRow[]>([]);
  const [onTime, setOnTime] = useState<OnTimeRow>({ on_time: 0, late: 0, no_due_date: 0, on_time_pct: 0 });
  const [bottlenecks, setBottlenecks] = useState<BottleneckRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  // Close export menu on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) setExportMenuOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  useEffect(() => {
    loadData();
  }, [range]);

  async function loadData() {
    setLoading(true);
    try {
      const [tp, ta, mu, ra, ot, bn] = await Promise.all([
        reportRepo.getThroughput(range),
        reportRepo.getTurnaroundTimes(range),
        reportRepo.getMachineUtilization(range),
        reportRepo.getRushAnalysis(range),
        reportRepo.getOnTimeRate(range),
        reportRepo.getBottlenecks(range),
      ]);
      setThroughput(tp);
      setTurnaround(ta);
      setMachines(mu);
      setRush(ra);
      setOnTime(ot);
      setBottlenecks(bn);
    } catch (err) {
      debugLog.system("ERROR", "Failed to load production analytics", { error: String(err) });
    }
    setLoading(false);
  }

  function applyPreset(p: string) {
    setPreset(p);
    const now = new Date();
    switch (p) {
      case "30d": {
        const start = new Date(now); start.setDate(start.getDate() - 30);
        setRange({ startDate: start.toISOString().slice(0, 10), endDate: null });
        break;
      }
      case "90d": {
        const start = new Date(now); start.setDate(start.getDate() - 90);
        setRange({ startDate: start.toISOString().slice(0, 10), endDate: null });
        break;
      }
      case "year": {
        setRange({ startDate: `${now.getFullYear()}-01-01`, endDate: null });
        break;
      }
      default:
        setRange({ startDate: null, endDate: null });
    }
  }

  type ExportFormat = "csv" | "xlsx" | "pdf";

  function getExportData(): ExportData | null {
    const dateRangeLabel = range.startDate
      ? `${range.startDate}${range.endDate ? " to " + range.endDate : " to present"}`
      : "All time";

    switch (tab) {
      case "throughput":
        return {
          name: "throughput",
          title: "Production Throughput",
          headers: ["period", "completed", "delivered"],
          headerLabels: ["Period", "Completed", "Delivered"],
          rows: throughput as unknown as Record<string, unknown>[],
          dateRange: dateRangeLabel,
        };
      case "turnaround":
        return {
          name: "turnaround",
          title: "Turnaround Times",
          headers: ["order_number", "garment_type", "turnaround_days"],
          headerLabels: ["Order", "Garment Type", "Days"],
          rows: turnaround as unknown as Record<string, unknown>[],
          summaryCards: [{ label: "Avg Turnaround", value: `${avgTurnaround} days` }],
          dateRange: dateRangeLabel,
        };
      case "machines":
        return {
          name: "machine_utilization",
          title: "Machine Utilization",
          headers: ["machine", "order_count", "total_quantity"],
          headerLabels: ["Machine", "Orders", "Total Items"],
          rows: machines as unknown as Record<string, unknown>[],
          dateRange: dateRangeLabel,
        };
      case "rush":
        return {
          name: "rush_analysis",
          title: "Rush Order Analysis",
          headers: ["customer_name", "rush_count", "total_count", "rush_pct"],
          headerLabels: ["Customer", "Rush Orders", "Total Orders", "Rush %"],
          rows: rush as unknown as Record<string, unknown>[],
          summaryCards: [
            { label: "Total Rush", value: String(rush.reduce((s, r) => s + r.rush_count, 0)) },
            { label: "Total Orders", value: String(rush.reduce((s, r) => s + r.total_count, 0)) },
            { label: "Rush %", value: `${overallRushPct}%` },
          ],
          dateRange: dateRangeLabel,
        };
      case "ontime":
        return {
          name: "on_time_delivery",
          title: "On-Time Delivery",
          headers: ["metric", "value"],
          headerLabels: ["Metric", "Value"],
          rows: [
            { metric: "On Time", value: onTime.on_time },
            { metric: "Late", value: onTime.late },
            { metric: "No Due Date", value: onTime.no_due_date },
            { metric: "On-Time Rate", value: `${onTime.on_time_pct}%` },
          ],
          dateRange: dateRangeLabel,
        };
      case "bottlenecks":
        return {
          name: "bottlenecks",
          title: "Bottleneck Analysis",
          headers: ["status", "avg_days_in_status", "order_count"],
          headerLabels: ["Status", "Avg Days", "Orders"],
          rows: bottlenecks.map((r) => ({
            ...r,
            status: STATUS_LABELS[r.status] || r.status,
          })) as unknown as Record<string, unknown>[],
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
      const today = new Date().toISOString().slice(0, 10);
      const ext = format === "xlsx" ? "xlsx" : format === "pdf" ? "pdf" : "csv";
      const filterName = format === "xlsx" ? "Excel" : format === "pdf" ? "PDF" : "CSV";
      const defaultName = `aimbroidery_production_${data.name}_${today}.${ext}`;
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
      const tmp = await join(dir, `tmp_production_export.${ext}`);
      await writeFile(tmp, content, { baseDir: BaseDirectory.AppData });
      await invoke("copy_file_to", { source: tmp, destination: dest });
    } catch (e) {
      debugLog.system("ERROR", "Production export failed", { error: String(e) });
    } finally {
      setExporting(false);
    }
  }

  const avgTurnaround = turnaround.length > 0
    ? Math.round(turnaround.reduce((s, r) => s + r.turnaround_days, 0) / turnaround.length * 10) / 10
    : 0;

  const totalRush = rush.reduce((s, r) => s + r.rush_count, 0);
  const totalOrders = rush.reduce((s, r) => s + r.total_count, 0);
  const overallRushPct = totalOrders > 0 ? Math.round(totalRush / totalOrders * 100) : 0;

  const tabs: { id: Tab; label: string; icon: typeof BarChart3 }[] = [
    { id: "throughput", label: "Throughput", icon: TrendingUp },
    { id: "turnaround", label: "Turnaround", icon: Clock },
    { id: "machines", label: "Machines", icon: Cpu },
    { id: "rush", label: "Rush Orders", icon: Zap },
    { id: "ontime", label: "On-Time", icon: Target },
    { id: "bottlenecks", label: "Bottlenecks", icon: AlertTriangle },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BarChart3 size={24} /> Production Analytics
        </h1>
        <div className="flex gap-2 items-center">
          {/* Export dropdown */}
          <div className="relative" ref={exportRef}>
            <button
              onClick={() => setExportMenuOpen(!exportMenuOpen)}
              disabled={exporting || loading}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-border hover:bg-surface-alt cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Download size={14} />
              {exporting ? "Exporting..." : "Export"}
              <ChevronDown size={12} />
            </button>
            {exportMenuOpen && (
              <div className="absolute right-0 top-full mt-1 bg-surface border border-border rounded-lg shadow-lg z-20 py-1 min-w-[120px]">
                {(["csv", "xlsx", "pdf"] as ExportFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => handleExport(fmt)}
                    className="w-full text-left px-3 py-1.5 text-sm hover:bg-surface-alt cursor-pointer"
                  >
                    {fmt === "csv" ? "CSV" : fmt === "xlsx" ? "Excel (.xlsx)" : "PDF"}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-border hover:bg-surface-alt cursor-pointer transition-colors"
          >
            <Printer size={14} /> Print
          </button>
          {[
            { id: "30d", label: "30 Days" },
            { id: "90d", label: "90 Days" },
            { id: "year", label: "This Year" },
            { id: "all", label: "All Time" },
          ].map((p) => (
            <button
              key={p.id}
              onClick={() => applyPreset(p.id)}
              className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer border transition-colors ${
                preset === p.id
                  ? "bg-primary text-white border-primary"
                  : "border-border hover:bg-surface-alt"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <SummaryCard
          label="Completed This Period"
          value={throughput.reduce((s, r) => s + r.completed, 0).toString()}
          icon={<CheckCircle size={18} className="text-success" />}
        />
        <SummaryCard
          label="Avg Turnaround"
          value={avgTurnaround ? `${avgTurnaround}d` : "—"}
          icon={<Clock size={18} className="text-primary" />}
        />
        <SummaryCard
          label="Rush Orders"
          value={`${overallRushPct}%`}
          icon={<Zap size={18} className="text-warning" />}
        />
        <SummaryCard
          label="On-Time Rate"
          value={`${onTime.on_time_pct}%`}
          icon={<Target size={18} className="text-info" />}
        />
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-border overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors border-b-2 ${
              tab === t.id
                ? "border-primary text-primary"
                : "border-transparent text-text-muted hover:text-text"
            }`}
          >
            <t.icon size={14} />
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-center text-text-muted py-12">Loading analytics...</div>
      ) : (
        <div>
          {tab === "throughput" && <ThroughputChart data={throughput} />}
          {tab === "turnaround" && <TurnaroundTable data={turnaround} avg={avgTurnaround} />}
          {tab === "machines" && <MachineChart data={machines} />}
          {tab === "rush" && <RushTable data={rush} />}
          {tab === "ontime" && <OnTimeChart data={onTime} />}
          {tab === "bottlenecks" && <BottleneckChart data={bottlenecks} />}
        </div>
      )}
    </div>
  );
}

// ── Sub-components ──────────────────────────────────────────────────────────

function SummaryCard({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="bg-surface border border-border rounded-lg p-4">
      <div className="flex items-center gap-2 mb-1">{icon}<span className="text-xs text-text-muted">{label}</span></div>
      <div className="text-2xl font-bold">{value}</div>
    </div>
  );
}

function ThroughputChart({ data }: { data: ThroughputRow[] }) {
  if (data.length === 0) return <EmptyState message="No completed orders to show throughput." />;
  return (
    <div>
      <h3 className="text-sm font-semibold mb-3">Orders Completed per Month</h3>
      <ResponsiveContainer width="100%" height={300}>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="period" tick={{ fontSize: 12 }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
          <Tooltip />
          <Bar dataKey="completed" fill="#3b82f6" name="Completed" radius={[4, 4, 0, 0]} />
          <Bar dataKey="delivered" fill="#10b981" name="Delivered" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function TurnaroundTable({ data, avg }: { data: TurnaroundRow[]; avg: number }) {
  if (data.length === 0) return <EmptyState message="No turnaround data — complete orders through the approved → completed workflow." />;

  // Group by garment type for averages
  const byType: Record<string, { total: number; count: number }> = {};
  for (const r of data) {
    const key = r.garment_type || "Not specified";
    if (!byType[key]) byType[key] = { total: 0, count: 0 };
    byType[key].total += r.turnaround_days;
    byType[key].count += 1;
  }
  const typeAvgs = Object.entries(byType).map(([type, v]) => ({
    type,
    avg_days: Math.round(v.total / v.count * 10) / 10,
    count: v.count,
  })).sort((a, b) => b.avg_days - a.avg_days);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <h3 className="text-sm font-semibold">Turnaround Time (Approved → Completed)</h3>
        <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded">Avg: {avg} days</span>
      </div>

      {typeAvgs.length > 1 && (
        <div>
          <h4 className="text-xs font-medium text-text-muted mb-2">By Garment Type</h4>
          <ResponsiveContainer width="100%" height={Math.max(150, typeAvgs.length * 40)}>
            <BarChart data={typeAvgs} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis type="number" tick={{ fontSize: 12 }} />
              <YAxis dataKey="type" type="category" width={120} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v) => `${v} days`} />
              <Bar dataKey="avg_days" fill="#3b82f6" name="Avg Days" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="border border-border rounded overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-surface-alt text-text-muted text-xs">
            <tr>
              <th className="text-left px-3 py-2">Order</th>
              <th className="text-left px-3 py-2">Garment</th>
              <th className="text-right px-3 py-2">Days</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.slice(0, 20).map((r) => (
              <tr key={r.order_id} className="hover:bg-surface-alt/50">
                <td className="px-3 py-1.5 font-mono">{r.order_number}</td>
                <td className="px-3 py-1.5 text-text-muted">{r.garment_type || "—"}</td>
                <td className={`px-3 py-1.5 text-right font-medium ${r.turnaround_days > avg * 1.5 ? "text-danger" : ""}`}>
                  {r.turnaround_days}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MachineChart({ data }: { data: MachineUtilRow[] }) {
  if (data.length === 0) return <EmptyState message="No machine assignments found. Assign machines to orders to see utilization." />;
  return (
    <div>
      <h3 className="text-sm font-semibold mb-3">Orders by Machine</h3>
      <ResponsiveContainer width="100%" height={Math.max(200, data.length * 50)}>
        <BarChart data={data} layout="vertical">
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12 }} />
          <YAxis dataKey="machine" type="category" width={120} tick={{ fontSize: 11 }} />
          <Tooltip />
          <Bar dataKey="order_count" fill="#8b5cf6" name="Orders" radius={[0, 4, 4, 0]} />
          <Bar dataKey="total_quantity" fill="#ec4899" name="Total Items" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function RushTable({ data }: { data: RushAnalysisRow[] }) {
  if (data.length === 0) return <EmptyState message="No rush orders found." />;

  const totalRush = data.reduce((s, r) => s + r.rush_count, 0);
  const totalAll = data.reduce((s, r) => s + r.total_count, 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <h3 className="text-sm font-semibold">Rush Order Analysis</h3>
        <span className="text-xs bg-warning/10 text-warning px-2 py-0.5 rounded">
          {totalRush} of {totalAll} orders ({totalAll > 0 ? Math.round(totalRush / totalAll * 100) : 0}%)
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <ResponsiveContainer width="100%" height={250}>
          <PieChart>
            <Pie
              data={[
                { name: "Rush", value: totalRush },
                { name: "Standard", value: totalAll - totalRush },
              ]}
              cx="50%"
              cy="50%"
              outerRadius={80}
              dataKey="value"
              label={({ name, percent }: { name?: string; percent?: number }) => `${name ?? ''} ${((percent ?? 0) * 100).toFixed(0)}%`}
            >
              <Cell fill="#f59e0b" />
              <Cell fill="#3b82f6" />
            </Pie>
            <Legend />
          </PieChart>
        </ResponsiveContainer>

        <div className="border border-border rounded overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-surface-alt text-text-muted text-xs">
              <tr>
                <th className="text-left px-3 py-2">Customer</th>
                <th className="text-right px-3 py-2">Rush</th>
                <th className="text-right px-3 py-2">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.slice(0, 10).map((r, i) => (
                <tr key={i} className="hover:bg-surface-alt/50">
                  <td className="px-3 py-1.5">{r.customer_name}</td>
                  <td className="px-3 py-1.5 text-right">{r.rush_count}/{r.total_count}</td>
                  <td className="px-3 py-1.5 text-right font-medium">{r.rush_pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function OnTimeChart({ data }: { data: OnTimeRow }) {
  const total = data.on_time + data.late;
  if (total === 0) return <EmptyState message="No completed orders with due dates to calculate on-time rate." />;

  const chartData = [
    { name: "On Time", value: data.on_time },
    { name: "Late", value: data.late },
  ];

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold">On-Time Delivery Rate</h3>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
        <ResponsiveContainer width="100%" height={250}>
          <PieChart>
            <Pie
              data={chartData}
              cx="50%"
              cy="50%"
              innerRadius={60}
              outerRadius={90}
              dataKey="value"
              label={({ name, percent }: { name?: string; percent?: number }) => `${name ?? ''} ${((percent ?? 0) * 100).toFixed(0)}%`}
            >
              <Cell fill="#10b981" />
              <Cell fill="#ef4444" />
            </Pie>
            <Legend />
          </PieChart>
        </ResponsiveContainer>
        <div className="space-y-3">
          <div className="flex justify-between border-b border-border pb-2">
            <span className="text-sm text-text-muted">On Time</span>
            <span className="font-bold text-success">{data.on_time}</span>
          </div>
          <div className="flex justify-between border-b border-border pb-2">
            <span className="text-sm text-text-muted">Late</span>
            <span className="font-bold text-danger">{data.late}</span>
          </div>
          <div className="flex justify-between border-b border-border pb-2">
            <span className="text-sm text-text-muted">No Due Date</span>
            <span className="font-bold">{data.no_due_date}</span>
          </div>
          <div className="flex justify-between pt-1">
            <span className="text-sm font-semibold">On-Time Rate</span>
            <span className={`text-xl font-bold ${data.on_time_pct >= 80 ? "text-success" : data.on_time_pct >= 60 ? "text-warning" : "text-danger"}`}>
              {data.on_time_pct}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function BottleneckChart({ data }: { data: BottleneckRow[] }) {
  if (data.length === 0) return <EmptyState message="Not enough status change data to identify bottlenecks." />;

  const chartData = data.map((r) => ({
    ...r,
    status: STATUS_LABELS[r.status] || r.status,
  }));

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold">Average Days in Each Status (Bottleneck Analysis)</h3>
      <ResponsiveContainer width="100%" height={Math.max(200, chartData.length * 60)}>
        <BarChart data={chartData} layout="vertical">
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis type="number" tick={{ fontSize: 12 }} label={{ value: "Days", position: "insideBottomRight", offset: -5, fontSize: 12 }} />
          <YAxis dataKey="status" type="category" width={120} tick={{ fontSize: 11 }} />
          <Tooltip formatter={(v) => `${v} days`} />
          <Bar dataKey="avg_days_in_status" name="Avg Days" radius={[0, 4, 4, 0]}>
            {chartData.map((_, i) => (
              <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <div className="text-xs text-text-muted">
        Based on {data.reduce((s, r) => s + r.order_count, 0)} status transitions.
        Longer bars indicate where orders spend the most time.
      </div>
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return <SharedEmptyState icon={BarChart3} title={message} />;
}
