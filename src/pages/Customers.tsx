import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Search, Users } from "lucide-react";
import { customerRepo } from "../lib/repositories";
import LoadingSpinner from "../components/LoadingSpinner";
import EmptyState from "../components/EmptyState";

export function Customers() {
  const [customers, setCustomers] = useState<customerRepo.CustomerWithCounts[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    loadCustomers();
  }, []);

  async function loadCustomers() {
    const rows = await customerRepo.getAll();
    setCustomers(rows);
    setLoading(false);
  }

  if (loading) return <LoadingSpinner message="Loading customers..." />;

  const filtered = customers.filter((c) => {
    const term = filter.toLowerCase();
    return (
      c.name.toLowerCase().includes(term) ||
      c.company?.toLowerCase().includes(term) ||
      c.email?.toLowerCase().includes(term)
    );
  });

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Customers</h1>
        <button
          onClick={() => navigate("/customers/new")}
          className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium cursor-pointer"
        >
          <Plus size={16} />
          Add Customer
        </button>
      </div>

      {/* Search */}
      <div className="mb-4 relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
        <input
          type="text"
          placeholder="Filter customers..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="w-full pl-9 pr-4 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
        />
      </div>

      {/* Table */}
      <div className="bg-surface rounded-lg border border-border overflow-hidden">
        {filtered.length === 0 ? (
          customers.length === 0 ? (
            <EmptyState icon={Users} title="No customers yet" actionLabel="Add your first customer" actionTo="/customers/new" />
          ) : (
            <EmptyState title={`No customers match "${filter}"`} />
          )
        ) : (
          <table className="w-full" aria-label="Customers">
            <thead>
              <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Company</th>
                <th className="px-4 py-2.5">Contact</th>
                <th className="px-4 py-2.5 text-center">Orders</th>
                <th className="px-4 py-2.5 text-center">Designs</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.id} className="border-t border-border hover:bg-surface-alt">
                  <td className="px-4 py-2.5">
                    <Link to={`/customers/${c.id}`} className="text-primary hover:text-primary-hover font-medium text-sm">
                      {c.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">{c.company || "—"}</td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">
                    {c.email || c.phone || "—"}
                  </td>
                  <td className="px-4 py-2.5 text-sm text-center">{c.order_count}</td>
                  <td className="px-4 py-2.5 text-sm text-center">{c.design_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
