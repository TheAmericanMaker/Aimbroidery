import { useEffect, useState } from "react";
import {
  Trash2, RotateCcw, AlertTriangle, ShoppingCart, Users, Palette,
  FileText, Ribbon, Search, Package,
} from "lucide-react";
import LoadingSpinner from "../components/LoadingSpinner";
import { RoleGate } from "../components/RoleGate";
import { trashRepo } from "../lib/repositories";
import type { TrashItem, TrashEntityType } from "../lib/repositories/trashRepository";
import { settingsRepo } from "../lib/repositories";

const entityIcons: Record<TrashEntityType, React.ElementType> = {
  supply: Package,
  order: ShoppingCart,
  customer: Users,
  design: Palette,
  invoice: FileText,
  thread_spool: Ribbon,
};

const entityLabels: Record<TrashEntityType, string> = {
  order: "Order",
  customer: "Customer",
  design: "Design",
  invoice: "Invoice",
  thread_spool: "Thread Spool",
  supply: "Supply",
};

type FilterType = "all" | TrashEntityType;

function timeAgo(dateStr: string): string {
  const now = new Date();
  const then = new Date(dateStr);
  const diffMs = now.getTime() - then.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 30) return `${diffDays} days ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths === 1) return "1 month ago";
  return `${diffMonths} months ago`;
}

export function Trash() {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [filter, setFilter] = useState<FilterType>("all");
  const [search, setSearch] = useState("");
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<{ type: TrashEntityType; id: number } | null>(null);
  const [autoPurgeDays, setAutoPurgeDays] = useState(30);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    const [trashItems, purgeSetting] = await Promise.all([
      trashRepo.listAll(),
      settingsRepo.get("trash_auto_purge_days"),
    ]);
    setItems(trashItems);
    if (purgeSetting) setAutoPurgeDays(parseInt(purgeSetting) || 30);
    setLoading(false);
  }

  async function handleRestore(entityType: TrashEntityType, id: number) {
    await trashRepo.restoreItem(entityType, id);
    setItems((prev) => prev.filter((i) => !(i.entity_type === entityType && i.id === id)));
  }

  async function handlePermanentDelete(entityType: TrashEntityType, id: number) {
    await trashRepo.permanentlyDeleteItem(entityType, id);
    setItems((prev) => prev.filter((i) => !(i.entity_type === entityType && i.id === id)));
    setConfirmDeleteId(null);
  }

  async function handleEmptyTrash() {
    await trashRepo.emptyAll();
    setItems([]);
    setConfirmEmpty(false);
  }

  async function handleAutoPurgeChange(days: number) {
    setAutoPurgeDays(days);
    await settingsRepo.set("trash_auto_purge_days", String(days));
  }

  const filtered = items.filter((item) => {
    if (filter !== "all" && item.entity_type !== filter) return false;
    if (search) {
      const term = search.toLowerCase();
      return item.label.toLowerCase().includes(term) || item.secondary?.toLowerCase().includes(term);
    }
    return true;
  });

  // Count by type for filter badges
  const counts: Record<string, number> = { all: items.length };
  for (const item of items) {
    counts[item.entity_type] = (counts[item.entity_type] || 0) + 1;
  }

  if (loading) return <LoadingSpinner message="Loading trash..." />;

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <Trash2 size={24} className="text-text-muted" />
          <div>
            <h1 className="text-2xl font-bold">Trash</h1>
            <p className="text-text-muted text-sm">
              {items.length === 0
                ? "Trash is empty"
                : `${items.length} deleted item${items.length !== 1 ? "s" : ""}`}
            </p>
          </div>
        </div>
        {items.length > 0 && (
          <button
            onClick={() => setConfirmEmpty(true)}
            className="flex items-center gap-2 bg-red-600 text-white px-4 py-2 rounded-lg hover:bg-red-700 transition-colors text-sm font-medium cursor-pointer"
          >
            <Trash2 size={14} />
            Empty Trash
          </button>
        )}
      </div>

      {/* Auto-purge setting */}
      <div className="bg-surface rounded-lg border border-border p-3 mb-4 flex items-center justify-between text-sm">
        <span className="text-text-muted">Auto-purge items older than:</span>
        <select
          value={autoPurgeDays}
          onChange={(e) => handleAutoPurgeChange(parseInt(e.target.value))}
          className="bg-surface-alt border border-border rounded px-2 py-1 text-sm cursor-pointer"
        >
          <option value={7}>7 days</option>
          <option value={14}>14 days</option>
          <option value={30}>30 days</option>
          <option value={60}>60 days</option>
          <option value={90}>90 days</option>
          <option value={0}>Never</option>
        </select>
      </div>

      {items.length > 0 && (
        <>
          {/* Filters and search */}
          <div className="flex items-center gap-3 mb-4">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                type="text"
                placeholder="Search trash..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-surface border border-border rounded-lg text-sm"
              />
            </div>
          </div>

          {/* Type filter chips */}
          <div className="flex flex-wrap gap-2 mb-4">
            {(["all", "order", "customer", "design", "invoice", "thread_spool", "supply"] as FilterType[]).map((type) => {
              const count = counts[type] || 0;
              if (type !== "all" && count === 0) return null;
              return (
                <button
                  key={type}
                  onClick={() => setFilter(type)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                    filter === type
                      ? "bg-primary text-white"
                      : "bg-surface-alt text-text-muted hover:text-text"
                  }`}
                >
                  {type === "all" ? "All" : entityLabels[type as TrashEntityType]}
                  {count > 0 && <span className="ml-1.5 opacity-70">({count})</span>}
                </button>
              );
            })}
          </div>

          {/* Item list */}
          <div className="space-y-1">
            {filtered.map((item) => {
              const Icon = entityIcons[item.entity_type];
              const isConfirmingDelete = confirmDeleteId?.type === item.entity_type && confirmDeleteId?.id === item.id;

              return (
                <div
                  key={`${item.entity_type}-${item.id}`}
                  className="flex items-center gap-3 bg-surface border border-border rounded-lg px-4 py-3 group"
                >
                  <Icon size={16} className="text-text-muted shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm truncate">{item.label}</span>
                      <span className="text-xs bg-surface-alt text-text-muted px-1.5 py-0.5 rounded">
                        {entityLabels[item.entity_type]}
                      </span>
                    </div>
                    {item.secondary && (
                      <p className="text-xs text-text-muted truncate">{item.secondary}</p>
                    )}
                  </div>
                  <span className="text-xs text-text-muted shrink-0">
                    {timeAgo(item.deleted_at)}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => handleRestore(item.entity_type, item.id)}
                      className="p-1.5 text-text-muted hover:text-primary hover:bg-surface-alt rounded transition-colors cursor-pointer"
                      title="Restore"
                    >
                      <RotateCcw size={14} />
                    </button>
                    <RoleGate action="delete_orders">
                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handlePermanentDelete(item.entity_type, item.id)}
                            className="px-2 py-1 text-xs bg-red-600 text-white rounded hover:bg-red-700 cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 text-xs bg-surface-alt text-text-muted rounded hover:text-text cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteId({ type: item.entity_type, id: item.id })}
                          className="p-1.5 text-text-muted hover:text-red-500 hover:bg-surface-alt rounded transition-colors cursor-pointer"
                          title="Delete permanently"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </RoleGate>
                  </div>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <p className="text-center text-text-muted py-8 text-sm">
                No items match your filter.
              </p>
            )}
          </div>
        </>
      )}

      {!loading && items.length === 0 && (
        <div className="text-center py-16">
          <Trash2 size={48} className="mx-auto text-text-muted/30 mb-3" />
          <p className="text-text-muted">Nothing in the trash.</p>
          <p className="text-text-muted text-sm mt-1">Deleted items will appear here so you can restore or permanently remove them.</p>
        </div>
      )}

      {/* Empty Trash Confirmation Modal */}
      {confirmEmpty && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-xl border border-border p-6 max-w-sm mx-4 shadow-lg">
            <div className="flex items-center gap-3 mb-3">
              <AlertTriangle size={20} className="text-red-500 shrink-0" />
              <h3 className="font-semibold">Empty Trash?</h3>
            </div>
            <p className="text-sm text-text-muted mb-4">
              This will permanently delete all {items.length} item{items.length !== 1 ? "s" : ""} in the trash.
              This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmEmpty(false)}
                className="px-4 py-2 text-sm bg-surface-alt rounded-lg hover:bg-surface-alt/70 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleEmptyTrash}
                className="px-4 py-2 text-sm bg-red-600 text-white rounded-lg hover:bg-red-700 cursor-pointer"
              >
                Empty Trash
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
