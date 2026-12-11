import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Search, Filter, ShoppingCart } from "lucide-react";
import { orderRepo } from "../lib/repositories";
import LoadingSpinner from "../components/LoadingSpinner";
import EmptyState from "../components/EmptyState";

interface Order {
  id: number;
  order_number: string;
  customer_name: string;
  customer_id: number;
  status: string;
  order_date: string;
  due_date: string | null;
  garment_type: string | null;
  quantity: number;
  total_price: number | null;
  rush: number;
}

const statusOptions = ["all", "quote", "approved", "in_production", "completed", "delivered", "cancelled"];
import { orderStatusColors as statusColors } from "../lib/statusColors";

export function Orders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const navigate = useNavigate();

  useEffect(() => {
    loadOrders();
  }, []);

  async function loadOrders() {
    const rows = await orderRepo.getAll();
    setOrders(rows);
    setLoading(false);
  }

  if (loading) return <LoadingSpinner message="Loading orders..." />;

  const filtered = orders.filter((o) => {
    const matchesStatus = statusFilter === "all" || o.status === statusFilter;
    const term = filter.toLowerCase();
    const matchesSearch =
      !term ||
      o.order_number.toLowerCase().includes(term) ||
      o.customer_name.toLowerCase().includes(term) ||
      o.garment_type?.toLowerCase().includes(term);
    return matchesStatus && matchesSearch;
  });

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Orders</h1>
        <button
          onClick={() => navigate("/orders/new")}
          className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium cursor-pointer"
        >
          <Plus size={16} />
          New Order
        </button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="text"
            placeholder="Search orders..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
          />
        </div>
        <div className="flex items-center gap-1">
          <Filter size={14} className="text-text-muted" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer"
          >
            {statusOptions.map((s) => (
              <option key={s} value={s}>
                {s === "all" ? "All statuses" : s.replace("_", " ")}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-surface rounded-lg border border-border overflow-hidden">
        {filtered.length === 0 ? (
          orders.length === 0 ? (
            <EmptyState icon={ShoppingCart} title="No orders yet" actionLabel="Create your first order" actionTo="/orders/new" />
          ) : (
            <EmptyState title="No orders match your filters" />
          )
        ) : (
          <table className="w-full" aria-label="Orders">
            <thead>
              <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                <th className="px-4 py-2.5">Order #</th>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Garment</th>
                <th className="px-4 py-2.5 text-center">Qty</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Due Date</th>
                <th className="px-4 py-2.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((o) => (
                <tr key={o.id} className="border-t border-border hover:bg-surface-alt">
                  <td className="px-4 py-2.5">
                    <Link to={`/orders/${o.id}`} className="text-primary hover:text-primary-hover font-medium text-sm">
                      {o.order_number}
                    </Link>
                    {o.rush === 1 && (
                      <span className="ml-2 text-xs bg-red-100 text-red-700 px-1.5 py-0.5 rounded-full font-medium">
                        RUSH
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-sm">
                    <Link to={`/customers/${o.customer_id}`} className="hover:text-primary">
                      {o.customer_name}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">{o.garment_type || "—"}</td>
                  <td className="px-4 py-2.5 text-sm text-center">{o.quantity}</td>
                  <td className="px-4 py-2.5">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[o.status] || ""}`}>
                      {o.status.replace("_", " ")}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">{o.due_date || "—"}</td>
                  <td className="px-4 py-2.5 text-sm text-right">
                    {o.total_price != null ? `$${o.total_price.toFixed(2)}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
