import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Search } from "lucide-react";
import LoadingSpinner from "../components/LoadingSpinner";
import EmptyState from "../components/EmptyState";
import { inventoryTxRepo } from "../lib/repositories";
import type { TransactionWithDetails } from "../lib/repositories/inventoryTransactionRepository";

type TransactionType =
  | "production_use"
  | "manual_adjustment"
  | "received_shipment"
  | "waste_breakage"
  | "initial_stock"
  | "return"
  | "correction";

const typeLabels: Record<TransactionType, string> = {
  production_use: "Production",
  received_shipment: "Received",
  manual_adjustment: "Adjustment",
  waste_breakage: "Waste",
  initial_stock: "Initial",
  return: "Return",
  correction: "Correction",
};

const typeBadgeColors: Record<TransactionType, string> = {
  production_use: "bg-status-red-bg text-status-red-text",
  received_shipment: "bg-status-green-bg text-status-green-text",
  manual_adjustment: "bg-status-gray-bg text-status-gray-text",
  waste_breakage: "bg-status-orange-bg text-status-orange-text",
  initial_stock: "bg-status-blue-bg text-status-blue-text",
  return: "bg-status-muted-bg text-status-muted-text",
  correction: "bg-status-gray-bg text-status-gray-text",
};

const allTypes: TransactionType[] = [
  "production_use",
  "received_shipment",
  "manual_adjustment",
  "waste_breakage",
  "initial_stock",
  "return",
  "correction",
];

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function InventoryLog() {
  const [transactions, setTransactions] = useState<TransactionWithDetails[]>([]);
  const [typeFilter, setTypeFilter] = useState<TransactionType | "all">("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadTransactions();
  }, []);

  async function loadTransactions() {
    const rows = await inventoryTxRepo.getRecent(200);
    setTransactions(rows);
    setLoading(false);
  }

  const filtered = transactions.filter((tx) => {
    const matchesType =
      typeFilter === "all" || tx.transaction_type === typeFilter;
    const term = search.toLowerCase();
    const matchesSearch =
      !term ||
      tx.item_name.toLowerCase().includes(term) ||
      tx.item_brand?.toLowerCase().includes(term) ||
      tx.item_color_code?.toLowerCase().includes(term);
    return matchesType && matchesSearch;
  });

  if (loading) return <LoadingSpinner message="Loading inventory log..." />;

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center gap-3 mb-6">
        <Link
          to="/thread-inventory"
          className="text-text-muted hover:text-text transition-colors"
        >
          <ArrowLeft size={20} />
        </Link>
        <h1 className="text-2xl font-bold">Inventory Activity Log</h1>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-4 mb-4">
        <select
          value={typeFilter}
          onChange={(e) =>
            setTypeFilter(e.target.value as TransactionType | "all")
          }
          className="border border-border rounded-lg px-3 py-2 text-sm bg-surface"
        >
          <option value="all">All Types</option>
          {allTypes.map((t) => (
            <option key={t} value={t}>
              {typeLabels[t]}
            </option>
          ))}
        </select>

        <div className="relative flex-1 max-w-sm">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
          />
          <input
            type="text"
            placeholder="Search item name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full border border-border rounded-lg pl-9 pr-3 py-2 text-sm outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-surface rounded-lg border border-border overflow-x-auto">
        <table className="w-full text-sm" aria-label="Inventory transactions">
          <thead>
            <tr className="border-b border-border text-left text-text-muted">
              <th className="px-4 py-3 font-medium">Date/Time</th>
              <th className="px-4 py-3 font-medium">Item</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 font-medium text-right">Change</th>
              <th className="px-4 py-3 font-medium text-right">Stock After</th>
              <th className="px-4 py-3 font-medium">Reference</th>
              <th className="px-4 py-3 font-medium text-right">Meters</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={7}>
                  <EmptyState title="No transactions found" />
                </td>
              </tr>
            )}
            {filtered.map((tx) => (
              <tr
                key={tx.id}
                className="border-b border-border hover:bg-surface-alt"
              >
                {/* Date/Time */}
                <td className="px-4 py-3 whitespace-nowrap text-text">
                  {formatDateTime(tx.created_at)}
                </td>

                {/* Item */}
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    {tx.hex_color && (
                      <span
                        className="inline-block w-4 h-4 rounded-full border border-border flex-shrink-0"
                        style={{ backgroundColor: tx.hex_color }}
                      />
                    )}
                    <div>
                      <div className="font-medium text-text">
                        {tx.item_name}
                      </div>
                      {tx.item_brand && (
                        <div className="text-xs text-text-muted">
                          {tx.item_brand}
                          {tx.item_color_code ? ` - ${tx.item_color_code}` : ""}
                        </div>
                      )}
                    </div>
                  </div>
                </td>

                {/* Type badge */}
                <td className="px-4 py-3">
                  <span
                    className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${
                      typeBadgeColors[tx.transaction_type as TransactionType] ??
                      "bg-status-gray-bg text-status-gray-text"
                    }`}
                  >
                    {typeLabels[tx.transaction_type as TransactionType] ??
                      tx.transaction_type}
                  </span>
                </td>

                {/* Change */}
                <td className="px-4 py-3 text-right">
                  <span
                    className={`font-mono font-medium ${
                      tx.quantity_change > 0
                        ? "text-success"
                        : tx.quantity_change < 0
                        ? "text-danger"
                        : "text-text-muted"
                    }`}
                  >
                    {tx.quantity_change > 0
                      ? `+${tx.quantity_change}`
                      : tx.quantity_change}
                  </span>
                </td>

                {/* Stock After */}
                <td className="px-4 py-3 text-right text-text">
                  {tx.quantity_after}
                </td>

                {/* Reference */}
                <td className="px-4 py-3 text-text">
                  {tx.order_number ? (
                    <Link
                      to={`/orders/${tx.reference_id}`}
                      className="text-primary hover:underline"
                    >
                      {tx.order_number}
                    </Link>
                  ) : tx.notes ? (
                    <span className="text-text-muted text-xs">{tx.notes}</span>
                  ) : (
                    <span className="text-text-muted">&mdash;</span>
                  )}
                </td>

                {/* Meters */}
                <td className="px-4 py-3 text-right text-text-muted">
                  {tx.meters_consumed != null
                    ? `~${Math.round(tx.meters_consumed)}m`
                    : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
