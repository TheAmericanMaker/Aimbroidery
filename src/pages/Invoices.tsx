import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Search, Filter, DollarSign, Calendar } from "lucide-react";
import { invoiceRepo } from "../lib/repositories";
import LoadingSpinner from "../components/LoadingSpinner";
import EmptyState from "../components/EmptyState";


interface Invoice {
  id: number;
  invoice_number: string;
  order_id: number | null;
  order_number: string | null;
  customer_id: number;
  customer_name: string;
  status: string;
  subtotal: number;
  total: number;
  issue_date: string | null;
  due_date: string | null;
  paid_date: string | null;
  created_at: string;
}

const statusOptions = ["all", "draft", "sent", "paid", "overdue", "cancelled"];
const dateRangeOptions = [
  { value: "all", label: "All time" },
  { value: "30", label: "Last 30 days" },
  { value: "60", label: "Last 60 days" },
  { value: "90", label: "Last 90 days" },
  { value: "180", label: "Last 6 months" },
  { value: "365", label: "Last 12 months" },
];
import { invoiceStatusColors as statusColors } from "../lib/statusColors";

export function Invoices() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateRange, setDateRange] = useState("all");
  const navigate = useNavigate();


  useEffect(() => {
    loadInvoices();
  }, []);

  async function loadInvoices() {
    const rows = await invoiceRepo.getAll();
    setInvoices(rows);
    setLoading(false);
  }

  if (loading) return <LoadingSpinner message="Loading invoices..." />;

  const filtered = invoices.filter((inv) => {
    const matchesStatus = statusFilter === "all" || inv.status === statusFilter;
    const term = filter.toLowerCase();
    const matchesSearch = !term ||
      inv.invoice_number.toLowerCase().includes(term) ||
      inv.customer_name.toLowerCase().includes(term) ||
      inv.order_number?.toLowerCase().includes(term);
    let matchesDate = true;
    if (dateRange !== "all") {
      // Drafts without an issue date always show
      if (!inv.issue_date && inv.status === "draft") {
        matchesDate = true;
      } else {
        const dateStr = inv.issue_date || inv.created_at;
        if (dateStr) {
          const cutoff = new Date();
          cutoff.setDate(cutoff.getDate() - Number(dateRange));
          matchesDate = new Date(dateStr) >= cutoff;
        }
      }
    }
    return matchesStatus && matchesSearch && matchesDate;
  });

  const totals = {
    outstanding: filtered.filter((i) => i.status === "sent" || i.status === "overdue").reduce((s, i) => s + i.total, 0),
    paid: filtered.filter((i) => i.status === "paid").reduce((s, i) => s + i.total, 0),
    draft: filtered.filter((i) => i.status === "draft").reduce((s, i) => s + i.total, 0),
  };

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Invoices</h1>
        <button onClick={() => navigate("/invoices/new")}
          className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
          <Plus size={16} /> New Invoice
        </button>
      </div>


      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-4 mb-6">
        <div className="bg-surface rounded-lg border border-border p-4">
          <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Outstanding</div>
          <div className="text-xl font-bold text-warning">${totals.outstanding.toFixed(2)}</div>
        </div>
        <div className="bg-surface rounded-lg border border-border p-4">
          <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Paid</div>
          <div className="text-xl font-bold text-success">${totals.paid.toFixed(2)}</div>
        </div>
        <div className="bg-surface rounded-lg border border-border p-4">
          <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Draft</div>
          <div className="text-xl font-bold text-text-muted">${totals.draft.toFixed(2)}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input type="text" placeholder="Search invoices..." value={filter} onChange={(e) => setFilter(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary" />
        </div>
        <div className="flex items-center gap-1">
          <Filter size={14} className="text-text-muted" />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
            className="border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
            {statusOptions.map((s) => (
              <option key={s} value={s}>{s === "all" ? "All statuses" : s}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1">
          <Calendar size={14} className="text-text-muted" />
          <select value={dateRange} onChange={(e) => setDateRange(e.target.value)}
            className="border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
            {dateRangeOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-surface rounded-lg border border-border overflow-hidden">
        {filtered.length === 0 ? (
          invoices.length === 0 ? (
            <EmptyState icon={DollarSign} title="No invoices yet" actionLabel="Create your first invoice" actionTo="/invoices/new" />
          ) : (
            <EmptyState title="No invoices match your filters" />
          )
        ) : (
          <table className="w-full" aria-label="Invoices">
            <thead>
              <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                <th className="px-4 py-2.5">Invoice #</th>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Order</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Issue Date</th>
                <th className="px-4 py-2.5">Due Date</th>
                <th className="px-4 py-2.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((inv) => (
                <tr key={inv.id} className="border-t border-border hover:bg-surface-alt">
                  <td className="px-4 py-2.5">
                    <Link to={`/invoices/${inv.id}`} className="text-primary hover:text-primary-hover font-medium text-sm">
                      {inv.invoice_number}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-sm">
                    <Link to={`/customers/${inv.customer_id}`} className="hover:text-primary">{inv.customer_name}</Link>
                  </td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">
                    {inv.order_id ? (
                      <Link to={`/orders/${inv.order_id}`} className="hover:text-primary">{inv.order_number}</Link>
                    ) : "—"}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[inv.status] || ""}`}>
                      {inv.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">{inv.issue_date || "—"}</td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">{inv.due_date || "—"}</td>
                  <td className="px-4 py-2.5 text-sm text-right font-medium">${inv.total.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
