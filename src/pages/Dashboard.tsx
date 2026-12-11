import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ShoppingCart, Users, Palette, AlertTriangle, Clock, DollarSign, Ribbon, TrendingUp, Zap, Target, CheckCircle } from "lucide-react";
import { dashboardRepo, orderRepo, reportRepo } from "../lib/repositories";
import { orderStatusColors } from "../lib/statusColors";


import type { ProductionSummary } from "../lib/repositories/reportRepository";
import LoadingSpinner from "../components/LoadingSpinner";
import EmptyState from "../components/EmptyState";

interface Stats {
  totalCustomers: number;
  totalDesigns: number;
  activeOrders: number;
  overdueOrders: number;
  outstandingInvoices: number;
}

export function Dashboard() {
  const [stats, setStats] = useState<Stats>({ totalCustomers: 0, totalDesigns: 0, activeOrders: 0, overdueOrders: 0, outstandingInvoices: 0 });
  const [recentOrders, setRecentOrders] = useState<orderRepo.RecentOrder[]>([]);
  const [inventory, setInventory] = useState<dashboardRepo.InventorySnapshot | null>(null);
  const [production, setProduction] = useState<ProductionSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadDashboard();
  }, []);

  async function loadDashboard() {
    try {
      const [dashboardStats, orders, invSnap] = await Promise.all([
        dashboardRepo.getStats(),
        orderRepo.getRecent(10),
        dashboardRepo.getInventorySnapshot(),
      ]);
      setStats(dashboardStats);
      setRecentOrders(orders);
      setInventory(invSnap);
      reportRepo.getProductionSummary().then(setProduction).catch(() => {});
    } catch {
      // DB may not be initialized yet on first load
    } finally {
      setLoading(false);
    }
  }

  const statusColors = orderStatusColors;

  if (loading) return <LoadingSpinner message="Loading dashboard..." />;

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold mb-6">Dashboard</h1>


      {/* Stats cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-8">
        <Link to="/orders" className="bg-surface rounded-lg p-4 border border-border hover:shadow-md transition-shadow">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-info-light rounded-lg">
              <ShoppingCart size={20} className="text-primary" />
            </div>
            <div>
              <div className="text-2xl font-bold">{stats.activeOrders}</div>
              <div className="text-sm text-text-muted">Active Orders</div>
            </div>
          </div>
        </Link>

        <Link to="/customers" className="bg-surface rounded-lg p-4 border border-border hover:shadow-md transition-shadow">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-success-light rounded-lg">
              <Users size={20} className="text-success" />
            </div>
            <div>
              <div className="text-2xl font-bold">{stats.totalCustomers}</div>
              <div className="text-sm text-text-muted">Customers</div>
            </div>
          </div>
        </Link>

        <Link to="/designs" className="bg-surface rounded-lg p-4 border border-border hover:shadow-md transition-shadow">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-accent-light rounded-lg">
              <Palette size={20} className="text-primary" />
            </div>
            <div>
              <div className="text-2xl font-bold">{stats.totalDesigns}</div>
              <div className="text-sm text-text-muted">Designs</div>
            </div>
          </div>
        </Link>

        <Link to="/invoices" className="bg-surface rounded-lg p-4 border border-border hover:shadow-md transition-shadow">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-warning-light rounded-lg">
              <DollarSign size={20} className="text-warning" />
            </div>
            <div>
              <div className="text-2xl font-bold">${stats.outstandingInvoices.toFixed(0)}</div>
              <div className="text-sm text-text-muted">Outstanding</div>
            </div>
          </div>
        </Link>

        <Link to="/orders" className={`rounded-lg p-4 border hover:shadow-md transition-shadow ${
          stats.overdueOrders > 0 ? "bg-danger-light border-danger/30" : "bg-surface border-border"
        }`}>
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-lg ${stats.overdueOrders > 0 ? "bg-danger-light" : "bg-surface-alt"}`}>
              <AlertTriangle size={20} className={stats.overdueOrders > 0 ? "text-danger" : "text-text-muted"} />
            </div>
            <div>
              <div className={`text-2xl font-bold ${stats.overdueOrders > 0 ? "text-danger" : ""}`}>{stats.overdueOrders}</div>
              <div className={`text-sm ${stats.overdueOrders > 0 ? "text-danger" : "text-text-muted"}`}>Overdue</div>
            </div>
          </div>
        </Link>
      </div>

      {/* Production Analytics Summary */}
      {production && (
        <Link to="/production-analytics" className="block mb-6">
          <div className="bg-surface rounded-lg border border-border p-4 hover:shadow-md transition-shadow">
            <h2 className="font-semibold text-sm flex items-center gap-2 mb-3">
              <TrendingUp size={16} className="text-primary" />
              Production Overview
              <span className="text-xs text-text-muted font-normal ml-auto">View details</span>
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="flex items-center gap-2">
                <CheckCircle size={16} className="text-success" />
                <div>
                  <div className="text-lg font-bold">{production.completedThisMonth}</div>
                  <div className="text-xs text-text-muted">Completed this month</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Clock size={16} className="text-primary" />
                <div>
                  <div className="text-lg font-bold">{production.avgTurnaroundDays ? `${production.avgTurnaroundDays}d` : "—"}</div>
                  <div className="text-xs text-text-muted">Avg turnaround</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Zap size={16} className="text-warning" />
                <div>
                  <div className="text-lg font-bold">{production.rushPct}%</div>
                  <div className="text-xs text-text-muted">Rush orders</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Target size={16} className="text-info" />
                <div>
                  <div className={`text-lg font-bold ${production.onTimePct >= 80 ? "text-success" : production.onTimePct >= 60 ? "text-warning" : "text-danger"}`}>
                    {production.onTimePct}%
                  </div>
                  <div className="text-xs text-text-muted">On-time rate</div>
                </div>
              </div>
            </div>
          </div>
        </Link>
      )}

      {/* Inventory Alerts */}
      {inventory && (inventory.lowStockCount > 0 || inventory.outOfStockCount > 0 || inventory.supplyLowStockCount > 0) && (
        <div className={`rounded-lg border p-4 mb-6 ${
          inventory.outOfStockCount > 0 ? "bg-danger-light border-danger/30" : "bg-warning-light border-warning/30"
        }`}>
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-semibold flex items-center gap-2 text-sm">
              <Ribbon size={16} className={inventory.outOfStockCount > 0 ? "text-danger" : "text-warning"} />
              Inventory Alerts
            </h2>
            <Link to="/thread-inventory" className="text-sm text-primary hover:text-primary-hover">
              View inventory
            </Link>
          </div>
          <div className="flex items-center gap-4 text-sm mb-2">
            {inventory.outOfStockCount > 0 && (
              <span className="text-danger font-medium">{inventory.outOfStockCount} out of stock</span>
            )}
            {inventory.lowStockCount > 0 && (
              <span className="text-warning font-medium">{inventory.lowStockCount} low stock</span>
            )}
            {inventory.supplyLowStockCount > 0 && (
              <span className="text-warning">{inventory.supplyLowStockCount} supplies low</span>
            )}
            <span className="text-text-muted">Thread value: ${inventory.totalValue.toFixed(0)}</span>
          </div>
          {inventory.lowStockItems.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {inventory.lowStockItems.map((item) => (
                <div key={item.id} className="flex items-center gap-1.5 bg-surface/80 rounded-full px-2.5 py-1 text-xs">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0 border border-border/50"
                    style={{ backgroundColor: item.hex_color || "#ccc" }} />
                  <span className="font-medium">{item.color_name}</span>
                  <span className={`font-mono ${item.quantity_on_hand <= 0 ? "text-danger" : "text-warning"}`}>
                    ({item.quantity_on_hand})
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Recent orders */}
      <div className="bg-surface rounded-lg border border-border">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="font-semibold flex items-center gap-2">
            <Clock size={16} />
            Recent Orders
          </h2>
          <Link to="/orders" className="text-sm text-primary hover:text-primary-hover">
            View all
          </Link>
        </div>

        {recentOrders.length === 0 ? (
          <EmptyState icon={ShoppingCart} title="No orders yet" actionLabel="Create your first order" actionTo="/orders/new" />
        ) : (
          <table className="w-full" aria-label="Recent orders">
            <thead>
              <tr className="text-left text-xs text-text-muted uppercase tracking-wide">
                <th className="px-4 py-2">Order #</th>
                <th className="px-4 py-2">Customer</th>
                <th className="px-4 py-2">Garment</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Due Date</th>
              </tr>
            </thead>
            <tbody>
              {recentOrders.map((order) => (
                <tr key={order.id} className="border-t border-border hover:bg-surface-alt">
                  <td className="px-4 py-2.5">
                    <Link to={`/orders/${order.id}`} className="text-primary hover:text-primary-hover font-medium text-sm">
                      {order.order_number}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-sm">{order.customer_name}</td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">{order.garment_type || "—"}</td>
                  <td className="px-4 py-2.5">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[order.status] || ""}`}>
                      {order.status.replace("_", " ")}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">{order.due_date || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
