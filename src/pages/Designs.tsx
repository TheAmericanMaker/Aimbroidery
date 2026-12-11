import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Search, Palette } from "lucide-react";
import { designRepo } from "../lib/repositories";
import LoadingSpinner from "../components/LoadingSpinner";
import EmptyState from "../components/EmptyState";

interface Design {
  id: number;
  name: string;
  customer_name: string | null;
  customer_id: number | null;
  placement: string | null;
  status: string;
  stitch_count: number | null;
  version_count: number;
  file_count: number;
}

import { designStatusColors as statusColors } from "../lib/statusColors";

export function Designs() {
  const [designs, setDesigns] = useState<Design[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    loadDesigns();
  }, []);

  async function loadDesigns() {
    const rows = await designRepo.getAll();
    setDesigns(rows);
    setLoading(false);
  }

  if (loading) return <LoadingSpinner message="Loading designs..." />;

  const filtered = designs.filter((d) => {
    const term = filter.toLowerCase();
    return (
      d.name.toLowerCase().includes(term) ||
      d.customer_name?.toLowerCase().includes(term) ||
      d.placement?.toLowerCase().includes(term)
    );
  });

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Designs</h1>
        <button
          onClick={() => navigate("/designs/new")}
          className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium cursor-pointer"
        >
          <Plus size={16} />
          New Design
        </button>
      </div>

      <div className="mb-4 relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
        <input
          type="text"
          placeholder="Search designs..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="w-full pl-9 pr-4 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
        />
      </div>

      <div className="bg-surface rounded-lg border border-border overflow-hidden">
        {filtered.length === 0 ? (
          designs.length === 0 ? (
            <EmptyState icon={Palette} title="No designs yet" actionLabel="Add your first design" actionTo="/designs/new" />
          ) : (
            <EmptyState title={`No designs match "${filter}"`} />
          )
        ) : (
          <table className="w-full" aria-label="Designs">
            <thead>
              <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                <th className="px-4 py-2.5">Design Name</th>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Placement</th>
                <th className="px-4 py-2.5 text-center">Versions</th>
                <th className="px-4 py-2.5 text-center">Files</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => (
                <tr key={d.id} className="border-t border-border hover:bg-surface-alt">
                  <td className="px-4 py-2.5">
                    <Link to={`/designs/${d.id}`} className="text-primary hover:text-primary-hover font-medium text-sm">
                      {d.name}
                    </Link>
                    {d.stitch_count && (
                      <span className="text-xs text-text-muted ml-2">{d.stitch_count.toLocaleString()} stitches</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-sm">
                    {d.customer_id ? (
                      <Link to={`/customers/${d.customer_id}`} className="hover:text-primary text-text-muted">
                        {d.customer_name}
                      </Link>
                    ) : (
                      <span className="text-text-muted">Stock design</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-sm text-text-muted">{d.placement || "—"}</td>
                  <td className="px-4 py-2.5 text-sm text-center">{d.version_count}</td>
                  <td className="px-4 py-2.5 text-sm text-center">{d.file_count}</td>
                  <td className="px-4 py-2.5">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[d.status] || ""}`}>
                      {d.status.replace("_", " ")}
                    </span>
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
