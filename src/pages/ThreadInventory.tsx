import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Search, Edit, Trash2, AlertTriangle, Wand2, History, Package } from "lucide-react";
import LoadingSpinner from "../components/LoadingSpinner";
import { threadSpoolRepo, inventoryTxRepo, supplyRepo } from "../lib/repositories";
import type { TransactionWithDetails } from "../lib/repositories/inventoryTransactionRepository";
import type { Supply, SupplyCategory } from "../lib/repositories/supplyRepository";
import { categoryLabels, unitOptions } from "../lib/repositories/supplyRepository";
import { lookupThreadColor, getSupportedBrands } from "../lib/threadColors";
import { lookupPantoneColor, formatPantoneCode } from "../lib/pantoneColors";
import { useConfirm } from "../components/ConfirmDialog";

interface Spool {
  id: number;
  thread_brand: string;
  color_code: string;
  color_name: string;
  hex_color: string | null;
  quantity_on_hand: number;
  minimum_stock: number;
  spool_size: string | null;
  cost_per_spool: number | null;
  supplier: string | null;
  notes: string | null;
  pantone_code: string | null;
}

const emptyForm = {
  thread_brand: "",
  color_code: "",
  color_name: "",
  hex_color: "#000000",
  quantity_on_hand: "0",
  minimum_stock: "1",
  spool_size: "",
  cost_per_spool: "",
  supplier: "",
  notes: "",
  pantone_code: "",
};

export function ThreadInventory() {
  const confirm = useConfirm();
  const [spools, setSpools] = useState<Spool[]>([]);
  const [filter, setFilter] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [showLowStockOnly, setShowLowStockOnly] = useState(false);
  const [usageMap, setUsageMap] = useState<Record<number, number>>({});
  const [activeTab, setActiveTab] = useState<"thread" | "supplies">("thread");

  // Supplies state
  const [supplies, setSupplies] = useState<Supply[]>([]);
  const [supplyFilter, setSupplyFilter] = useState("");
  const [supplyCategory, setSupplyCategory] = useState<SupplyCategory | "all">("all");
  const [showSupplyForm, setShowSupplyForm] = useState(false);
  const [editingSupplyId, setEditingSupplyId] = useState<number | null>(null);
  const emptySupplyForm = {
    category: "stabilizer" as SupplyCategory,
    name: "", brand: "", sku: "", variant: "",
    quantity_on_hand: "0", minimum_stock: "0", unit: "each",
    cost_per_unit: "", supplier: "", notes: "",
  };
  const [supplyForm, setSupplyForm] = useState(emptySupplyForm);
  const [supplyAdjustModal, setSupplyAdjustModal] = useState<{ supplyId: number; delta: number } | null>(null);
  const [supplyAdjustReason, setSupplyAdjustReason] = useState("manual_adjustment");
  const [supplyAdjustNotes, setSupplyAdjustNotes] = useState("");
  const [supplyAdjustQuantity, setSupplyAdjustQuantity] = useState(1);
  const [supplyHistoryModal, setSupplyHistoryModal] = useState<number | null>(null);
  const [supplyHistoryData, setSupplyHistoryData] = useState<import("../lib/repositories/inventoryTransactionRepository").InventoryTransaction[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([loadSpools(), loadSupplies()]).finally(() => setLoading(false));
  }, []);

  async function loadSpools() {
    const rows = await threadSpoolRepo.getAll();
    setSpools(rows);

    // Load active usage data
    const map = await threadSpoolRepo.getUsageMap();
    setUsageMap(map);
  }

  function startAdd() {
    setForm(emptyForm);
    setEditingId(null);
    setShowForm(true);
  }

  function startEdit(s: Spool) {
    setForm({
      thread_brand: s.thread_brand,
      color_code: s.color_code,
      color_name: s.color_name,
      hex_color: s.hex_color || "#000000",
      quantity_on_hand: s.quantity_on_hand.toString(),
      minimum_stock: s.minimum_stock.toString(),
      spool_size: s.spool_size || "",
      cost_per_spool: s.cost_per_spool?.toString() || "",
      supplier: s.supplier || "",
      notes: s.notes || "",
      pantone_code: s.pantone_code || "",
    });
    setEditingId(s.id);
    setShowForm(true);
  }

  function cancelForm() {
    setShowForm(false);
    setEditingId(null);
    setForm(emptyForm);
  }

  async function handleSave() {
    if (!form.thread_brand.trim() || !form.color_name.trim() || !form.color_code.trim()) return;

    const data = {
      thread_brand: form.thread_brand,
      color_code: form.color_code,
      color_name: form.color_name,
      hex_color: form.hex_color || null,
      quantity_on_hand: parseInt(form.quantity_on_hand) || 0,
      minimum_stock: parseInt(form.minimum_stock) || 1,
      spool_size: form.spool_size || null,
      cost_per_spool: parseFloat(form.cost_per_spool) || null,
      supplier: form.supplier || null,
      notes: form.notes || null,
      pantone_code: form.pantone_code || null,
    };

    if (editingId) {
      await threadSpoolRepo.update(editingId, data);
    } else {
      await threadSpoolRepo.create(data);
    }
    cancelForm();
    loadSpools();
  }

  async function handleDelete(id: number) {
    if (!(await confirm({ title: "Delete spool?", message: "This spool will be permanently removed from inventory.", confirmLabel: "Delete", variant: "danger" }))) return;
    await threadSpoolRepo.remove(id);
    loadSpools();
  }

  const [adjustModal, setAdjustModal] = useState<{ spoolId: number; delta: number } | null>(null);
  const [adjustReason, setAdjustReason] = useState<string>("manual_adjustment");
  const [adjustNotes, setAdjustNotes] = useState("");
  const [historyModal, setHistoryModal] = useState<number | null>(null);
  const [historyData, setHistoryData] = useState<TransactionWithDetails[]>([]);

  async function adjustQuantity(id: number, delta: number) {
    // For quick +/- buttons, show reason picker
    setAdjustModal({ spoolId: id, delta });
    setAdjustReason(delta > 0 ? "received_shipment" : "manual_adjustment");
    setAdjustNotes("");
  }

  async function confirmAdjust() {
    if (!adjustModal) return;
    await inventoryTxRepo.logThreadTransaction({
      thread_spool_id: adjustModal.spoolId,
      transaction_type: adjustReason as "manual_adjustment" | "received_shipment" | "waste_breakage" | "correction" | "return",
      quantity_change: adjustModal.delta,
      notes: adjustNotes || undefined,
    });
    setAdjustModal(null);
    loadSpools();
  }

  async function showHistory(spoolId: number) {
    setHistoryModal(spoolId);
    const txns = await inventoryTxRepo.getForSpool(spoolId, 30);
    setHistoryData(txns);
  }

  // --- Supplies CRUD ---
  async function loadSupplies() {
    const rows = await supplyRepo.getAll();
    setSupplies(rows);
  }

  function startAddSupply() {
    setSupplyForm(emptySupplyForm);
    setEditingSupplyId(null);
    setShowSupplyForm(true);
  }

  function startEditSupply(s: Supply) {
    setSupplyForm({
      category: s.category,
      name: s.name, brand: s.brand || "", sku: s.sku || "", variant: s.variant || "",
      quantity_on_hand: s.quantity_on_hand.toString(), minimum_stock: s.minimum_stock.toString(),
      unit: s.unit, cost_per_unit: s.cost_per_unit?.toString() || "",
      supplier: s.supplier || "", notes: s.notes || "",
    });
    setEditingSupplyId(s.id);
    setShowSupplyForm(true);
  }

  async function handleSaveSupply() {
    const data = {
      category: supplyForm.category,
      name: supplyForm.name.trim(),
      brand: supplyForm.brand.trim() || null,
      sku: supplyForm.sku.trim() || null,
      variant: supplyForm.variant.trim() || null,
      quantity_on_hand: parseFloat(supplyForm.quantity_on_hand) || 0,
      minimum_stock: parseFloat(supplyForm.minimum_stock) || 0,
      unit: supplyForm.unit,
      cost_per_unit: supplyForm.cost_per_unit ? parseFloat(supplyForm.cost_per_unit) : null,
      supplier: supplyForm.supplier.trim() || null,
      notes: supplyForm.notes.trim() || null,
    };
    if (editingSupplyId) {
      await supplyRepo.update(editingSupplyId, data);
    } else {
      await supplyRepo.create(data);
    }
    setShowSupplyForm(false);
    loadSupplies();
  }

  async function handleDeleteSupply(id: number) {
    if (!(await confirm({ title: "Delete supply item?", message: "This supply item will be permanently removed from inventory.", confirmLabel: "Delete", variant: "danger" }))) return;
    await supplyRepo.remove(id);
    loadSupplies();
  }

  function adjustSupplyQuantity(id: number, delta: number) {
    setSupplyAdjustModal({ supplyId: id, delta });
    setSupplyAdjustReason(delta > 0 ? "received_shipment" : "manual_adjustment");
    setSupplyAdjustNotes("");
    setSupplyAdjustQuantity(1);
  }

  async function confirmSupplyAdjust() {
    if (!supplyAdjustModal) return;
    await inventoryTxRepo.logSupplyTransaction({
      supply_id: supplyAdjustModal.supplyId,
      transaction_type: supplyAdjustReason as "manual_adjustment" | "received_shipment" | "waste_breakage" | "correction" | "return",
      quantity_change: Math.sign(supplyAdjustModal.delta) * supplyAdjustQuantity,
      notes: supplyAdjustNotes || undefined,
    });
    setSupplyAdjustModal(null);
    loadSupplies();
  }

  async function showSupplyHistory(supplyId: number) {
    setSupplyHistoryModal(supplyId);
    const txns = await inventoryTxRepo.getForSupply(supplyId, 30);
    setSupplyHistoryData(txns);
  }

  const filteredSupplies = supplies.filter((s) => {
    const term = supplyFilter.toLowerCase();
    const matchesSearch = !term || s.name.toLowerCase().includes(term) || (s.brand?.toLowerCase().includes(term) ?? false);
    const matchesCat = supplyCategory === "all" || s.category === supplyCategory;
    return matchesSearch && matchesCat;
  });

  const supplyLowCount = supplies.filter((s) => s.quantity_on_hand <= s.minimum_stock).length;

  const filtered = spools.filter((s) => {
    const term = filter.toLowerCase();
    const matchesSearch = !term ||
      s.color_name.toLowerCase().includes(term) ||
      s.color_code.toLowerCase().includes(term) ||
      s.thread_brand.toLowerCase().includes(term) ||
      (s.pantone_code?.toLowerCase().includes(term) ?? false);
    const matchesLowStock = !showLowStockOnly || s.quantity_on_hand <= s.minimum_stock;
    return matchesSearch && matchesLowStock;
  });

  const lowStockCount = spools.filter((s) => s.quantity_on_hand <= s.minimum_stock).length;

  if (loading) return <LoadingSpinner message="Loading inventory..." />;

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h1 className="text-2xl font-bold">Inventory</h1>
          <p className="text-sm text-text-muted">
            {activeTab === "thread"
              ? `${spools.length} thread colors tracked`
              : `${supplies.length} supply items tracked`}
            {" · "}<Link to="/inventory-log" className="text-primary hover:text-primary-hover">Activity log</Link>
          </p>
        </div>
        <button onClick={activeTab === "thread" ? startAdd : startAddSupply}
          className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium cursor-pointer">
          <Plus size={16} /> {activeTab === "thread" ? "Add Spool" : "Add Supply"}
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-4 border-b border-border">
        <button
          onClick={() => setActiveTab("thread")}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px cursor-pointer transition-colors ${
            activeTab === "thread" ? "border-primary text-primary" : "border-transparent text-text-muted hover:text-text"
          }`}
        >
          Thread Stock
          {lowStockCount > 0 && <span className="ml-1.5 text-xs bg-warning text-warning-foreground px-1.5 py-0.5 rounded-full">{lowStockCount}</span>}
        </button>
        <button
          onClick={() => setActiveTab("supplies")}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px cursor-pointer transition-colors ${
            activeTab === "supplies" ? "border-primary text-primary" : "border-transparent text-text-muted hover:text-text"
          }`}
        >
          Supplies
          {supplyLowCount > 0 && <span className="ml-1.5 text-xs bg-warning text-warning-foreground px-1.5 py-0.5 rounded-full">{supplyLowCount}</span>}
        </button>
      </div>

      {/* ===== SUPPLIES TAB ===== */}
      {activeTab === "supplies" && (
        <div>
          {/* Supply form */}
          {showSupplyForm && (
            <div className="bg-surface rounded-lg border border-border p-4 mb-4">
              <h3 className="font-semibold text-sm mb-3">{editingSupplyId ? "Edit Supply" : "Add Supply"}</h3>
              <div className="grid grid-cols-3 gap-3 mb-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Category *</label>
                  <select value={supplyForm.category}
                    onChange={(e) => setSupplyForm((f) => ({ ...f, category: e.target.value as SupplyCategory }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm cursor-pointer">
                    {(Object.entries(categoryLabels) as [SupplyCategory, string][]).map(([val, label]) => (
                      <option key={val} value={val}>{label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Name *</label>
                  <input type="text" value={supplyForm.name} placeholder="e.g., Medium Weight Cutaway"
                    onChange={(e) => setSupplyForm((f) => ({ ...f, name: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Brand</label>
                  <input type="text" value={supplyForm.brand} placeholder="e.g., Pellon"
                    onChange={(e) => setSupplyForm((f) => ({ ...f, brand: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm" />
                </div>
              </div>
              <div className="grid grid-cols-6 gap-3 mb-3">
                <div>
                  <label className="block text-xs font-medium mb-1">On Hand</label>
                  <input type="number" min="0" step="any" value={supplyForm.quantity_on_hand}
                    onChange={(e) => setSupplyForm((f) => ({ ...f, quantity_on_hand: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Min Stock</label>
                  <input type="number" min="0" step="any" value={supplyForm.minimum_stock}
                    onChange={(e) => setSupplyForm((f) => ({ ...f, minimum_stock: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Unit</label>
                  <select value={supplyForm.unit}
                    onChange={(e) => setSupplyForm((f) => ({ ...f, unit: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm cursor-pointer">
                    {unitOptions.map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Cost ($)</label>
                  <input type="number" step="0.01" value={supplyForm.cost_per_unit} placeholder="0.00"
                    onChange={(e) => setSupplyForm((f) => ({ ...f, cost_per_unit: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Supplier</label>
                  <input type="text" value={supplyForm.supplier}
                    onChange={(e) => setSupplyForm((f) => ({ ...f, supplier: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">SKU</label>
                  <input type="text" value={supplyForm.sku}
                    onChange={(e) => setSupplyForm((f) => ({ ...f, sku: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm" />
                </div>
              </div>
              <div className="mb-3">
                <label className="block text-xs font-medium mb-1">Notes</label>
                <input type="text" value={supplyForm.notes}
                  onChange={(e) => setSupplyForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm" />
              </div>
              <div className="flex justify-end gap-2">
                <button onClick={() => setShowSupplyForm(false)} className="px-3 py-1.5 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer">Cancel</button>
                <button onClick={handleSaveSupply} disabled={!supplyForm.name.trim()}
                  className="bg-primary text-white px-3 py-1.5 rounded-lg text-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer">
                  {editingSupplyId ? "Update" : "Add Supply"}
                </button>
              </div>
            </div>
          )}

          {/* Filters */}
          <div className="flex items-center gap-3 mb-4">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
              <input type="text" placeholder="Search supplies..." value={supplyFilter}
                onChange={(e) => setSupplyFilter(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-surface border border-border rounded-lg text-sm" />
            </div>
            <select value={supplyCategory}
              onChange={(e) => setSupplyCategory(e.target.value as SupplyCategory | "all")}
              className="bg-surface border border-border rounded-lg px-3 py-2 text-sm cursor-pointer">
              <option value="all">All Categories</option>
              {(Object.entries(categoryLabels) as [SupplyCategory, string][]).map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
            </select>
          </div>

          {/* Supply table */}
          <div className="bg-surface rounded-lg border border-border overflow-hidden">
            {filteredSupplies.length === 0 ? (
              <div className="px-4 py-12 text-center text-text-muted">
                {supplies.length === 0 ? (
                  <>
                    <Package size={32} className="mx-auto mb-2 opacity-30" />
                    <p className="mb-2">No supplies tracked yet</p>
                    <button onClick={startAddSupply} className="text-primary hover:text-primary-hover text-sm cursor-pointer">
                      Add your first supply
                    </button>
                  </>
                ) : <p>No supplies match your filter</p>}
              </div>
            ) : (
              <table className="w-full">
                <thead>
                  <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5">Brand</th>
                    <th className="px-4 py-2.5 text-center">On Hand</th>
                    <th className="px-4 py-2.5 text-center">Min</th>
                    <th className="px-4 py-2.5">Unit</th>
                    <th className="px-4 py-2.5 text-right">Cost</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSupplies.map((s) => {
                    const isLow = s.quantity_on_hand <= s.minimum_stock;
                    return (
                      <tr key={s.id} className={`border-t border-border hover:bg-surface-alt ${isLow ? "bg-warning-light" : ""}`}>
                        <td className="px-4 py-2.5 text-sm">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{s.name}</span>
                            {isLow && <AlertTriangle size={13} className="text-warning shrink-0" />}
                          </div>
                          {s.sku && <div className="text-xs text-text-muted">SKU: {s.sku}</div>}
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          <span className="bg-surface-alt px-2 py-0.5 rounded">{categoryLabels[s.category]}</span>
                        </td>
                        <td className="px-4 py-2.5 text-sm text-text-muted">{s.brand || "—"}</td>
                        <td className="px-4 py-2.5 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <button onClick={() => adjustSupplyQuantity(s.id, -1)}
                              className="w-6 h-6 rounded border border-border text-xs hover:bg-surface-alt cursor-pointer">-</button>
                            <span className={`text-sm font-medium w-8 text-center ${isLow ? "text-warning" : ""}`}>
                              {s.quantity_on_hand}
                            </span>
                            <button onClick={() => adjustSupplyQuantity(s.id, 1)}
                              className="w-6 h-6 rounded border border-border text-xs hover:bg-surface-alt cursor-pointer">+</button>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-sm text-center text-text-muted">{s.minimum_stock}</td>
                        <td className="px-4 py-2.5 text-sm text-text-muted">{s.unit}</td>
                        <td className="px-4 py-2.5 text-sm text-right text-text-muted">
                          {s.cost_per_unit != null ? `$${s.cost_per_unit.toFixed(2)}` : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button onClick={() => showSupplyHistory(s.id)} className="text-text-muted hover:text-primary cursor-pointer p-1" title="View history">
                              <History size={14} />
                            </button>
                            <button onClick={() => startEditSupply(s)} className="text-text-muted hover:text-primary cursor-pointer p-1">
                              <Edit size={14} />
                            </button>
                            <button onClick={() => handleDeleteSupply(s.id)} className="text-text-muted hover:text-danger cursor-pointer p-1">
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Supply value summary */}
          {supplies.length > 0 && (
            <div className="mt-4 flex items-center gap-6 text-sm text-text-muted">
              <span className="flex items-center gap-1">
                <Package size={14} /> Total items: {supplies.reduce((sum, s) => sum + s.quantity_on_hand, 0)}
              </span>
              <span>
                Supply value: ${supplies.reduce((sum, s) => sum + (s.cost_per_unit ?? 0) * s.quantity_on_hand, 0).toFixed(2)}
              </span>
              <span>{supplyLowCount} low stock</span>
            </div>
          )}
        </div>
      )}

      {/* ===== THREAD TAB ===== */}
      {activeTab === "thread" && <>

      {/* Low stock alert */}
      {lowStockCount > 0 && (
        <div className="bg-warning-light border border-warning/20 rounded-lg px-4 py-3 mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm text-warning">
            <AlertTriangle size={16} />
            <span><strong>{lowStockCount}</strong> color{lowStockCount > 1 ? "s" : ""} at or below minimum stock</span>
          </div>
          <button onClick={() => setShowLowStockOnly(!showLowStockOnly)}
            className={`text-xs px-3 py-1 rounded-lg border cursor-pointer ${
              showLowStockOnly ? "bg-status-yellow-bg border-warning/30" : "border-warning/30 hover:bg-warning-light"
            }`}>
            {showLowStockOnly ? "Show all" : "Show low stock only"}
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="mb-4 relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
        <input type="text" placeholder="Search by color, code, brand, or Pantone..."
          value={filter} onChange={(e) => setFilter(e.target.value)}
          className="w-full pl-9 pr-4 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary" />
      </div>

      {/* Add/Edit form */}
      {showForm && (
        <div className="bg-surface rounded-lg border-2 border-primary p-4 mb-4">
          <h3 className="text-sm font-semibold mb-3">{editingId ? "Edit Spool" : "Add New Spool"}</h3>
          <div className="grid grid-cols-4 gap-3 mb-3">
            <div>
              <label className="block text-xs font-medium mb-1">Brand *</label>
              <input type="text" value={form.thread_brand} placeholder="Madeira"
                list="spool-brands"
                onChange={(e) => {
                  const brand = e.target.value;
                  setForm((f) => {
                    const hex = lookupThreadColor(brand, f.color_code);
                    return { ...f, thread_brand: brand, ...(hex ? { hex_color: hex } : {}) };
                  });
                }}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              <datalist id="spool-brands">
                {getSupportedBrands().map((b) => <option key={b} value={b} />)}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Color Code *</label>
              <input type="text" value={form.color_code} placeholder="1177"
                onChange={(e) => {
                  const code = e.target.value;
                  setForm((f) => {
                    const hex = lookupThreadColor(f.thread_brand, code);
                    return { ...f, color_code: code, ...(hex ? { hex_color: hex } : {}) };
                  });
                }}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Color Name *</label>
              <input type="text" value={form.color_name} placeholder="Royal Blue"
                onChange={(e) => setForm((f) => ({ ...f, color_name: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Color Swatch</label>
              <input type="color" value={form.hex_color}
                onChange={(e) => setForm((f) => ({ ...f, hex_color: e.target.value }))}
                className="w-full h-[34px] border border-border rounded cursor-pointer" />
            </div>
          </div>
          <p className="text-xs text-text-muted">Approximate Pantone® TCX matches (screen approximations, not official Pantone values). PANTONE® is a registered trademark of Pantone LLC. Aimbroidery is not affiliated with or endorsed by Pantone.</p>
          {/* Pantone row */}
          <div className="grid grid-cols-4 gap-3 mb-3">
            <div>
              <label className="block text-xs font-medium mb-1">Pantone® TCX code</label>
              <input
                type="text"
                value={form.pantone_code}
                placeholder="19-4052 TCX"
                onChange={(e) => {
                  const code = e.target.value;
                  setForm((f) => {
                    const hex = lookupPantoneColor(code);
                    return { ...f, pantone_code: code, ...(hex ? { hex_color: hex } : {}) };
                  });
                }}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary font-mono"
              />
            </div>
            <div className="col-span-3 flex items-end pb-1">
              {form.pantone_code && lookupPantoneColor(form.pantone_code) ? (
                <span className="text-xs text-success flex items-center gap-1">
                  <Wand2 size={12} /> Approximate Pantone® TCX match — swatch filled
                </span>
              ) : form.pantone_code ? (
                <span className="text-xs text-text-muted">Pantone code stored — not in lookup table, set hex manually if needed</span>
              ) : (
                <span className="text-xs text-text-muted">Optional: enter Pantone FHI/TCX code to auto-fill the color swatch</span>
              )}
            </div>
          </div>
          <div className="grid grid-cols-5 gap-3 mb-3">
            <div>
              <label className="block text-xs font-medium mb-1">On Hand</label>
              <input type="number" min="0" value={form.quantity_on_hand}
                onChange={(e) => setForm((f) => ({ ...f, quantity_on_hand: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Min Stock</label>
              <input type="number" min="0" value={form.minimum_stock}
                onChange={(e) => setForm((f) => ({ ...f, minimum_stock: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Spool Size</label>
              <input type="text" value={form.spool_size} placeholder="5000m"
                onChange={(e) => setForm((f) => ({ ...f, spool_size: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Cost ($)</label>
              <input type="number" step="0.01" value={form.cost_per_spool} placeholder="0.00"
                onChange={(e) => setForm((f) => ({ ...f, cost_per_spool: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Supplier</label>
              <input type="text" value={form.supplier} placeholder="Supplier name"
                onChange={(e) => setForm((f) => ({ ...f, supplier: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
            </div>
          </div>
          <div className="mb-3">
            <label className="block text-xs font-medium mb-1">Notes</label>
            <input type="text" value={form.notes} placeholder="Any notes..."
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={cancelForm} className="px-3 py-1.5 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer">Cancel</button>
            <button onClick={handleSave}
              disabled={!form.thread_brand.trim() || !form.color_name.trim() || !form.color_code.trim()}
              className="bg-primary text-white px-3 py-1.5 rounded-lg text-sm hover:bg-primary-hover disabled:opacity-50 cursor-pointer">
              {editingId ? "Update" : "Add Spool"}
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="bg-surface rounded-lg border border-border overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-4 py-12 text-center text-text-muted">
            {spools.length === 0 ? (
              <>
                <p className="mb-2">No thread spools tracked yet</p>
                <button onClick={startAdd} className="text-primary hover:text-primary-hover text-sm cursor-pointer">
                  Add your first spool
                </button>
              </>
            ) : (
              <p>No spools match your search</p>
            )}
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                <th className="px-4 py-2.5">Color</th>
                <th className="px-4 py-2.5">Brand</th>
                <th className="px-4 py-2.5">Code</th>
                <th className="px-4 py-2.5">Pantone</th>
                <th className="px-4 py-2.5">Size</th>
                <th className="px-4 py-2.5 text-center">On Hand</th>
                <th className="px-4 py-2.5 text-center">Min</th>
                <th className="px-4 py-2.5 text-right">Cost</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => {
                const isLow = s.quantity_on_hand <= s.minimum_stock;
                return (
                  <tr key={s.id} className={`border-t border-border hover:bg-surface-alt ${isLow ? "bg-warning-light" : ""}`}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="w-4 h-4 rounded-full inline-block border border-border shrink-0"
                          style={{ backgroundColor: s.hex_color || "#ccc" }} />
                        <span className="font-medium">{s.color_name}</span>
                        {usageMap[s.id] && (
                          <span className="text-xs bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-medium shrink-0"
                            title={`Used in ${usageMap[s.id]} active order${usageMap[s.id] > 1 ? "s" : ""}`}>
                            In Use ({usageMap[s.id]})
                          </span>
                        )}
                        {isLow && <AlertTriangle size={13} className="text-warning shrink-0" />}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-sm">{s.thread_brand}</td>
                    <td className="px-4 py-2.5 text-sm font-mono">{s.color_code}</td>
                    <td className="px-4 py-2.5 text-sm font-mono text-text-muted">
                      {s.pantone_code ? formatPantoneCode(s.pantone_code) : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-text-muted">{s.spool_size || "—"}</td>
                    <td className="px-4 py-2.5 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button onClick={() => adjustQuantity(s.id, -1)}
                          className="w-6 h-6 rounded border border-border text-xs hover:bg-surface-alt cursor-pointer">-</button>
                        <span className={`text-sm font-medium w-8 text-center ${isLow ? "text-warning" : ""}`}>
                          {s.quantity_on_hand}
                        </span>
                        <button onClick={() => adjustQuantity(s.id, 1)}
                          className="w-6 h-6 rounded border border-border text-xs hover:bg-surface-alt cursor-pointer">+</button>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-center text-text-muted">{s.minimum_stock}</td>
                    <td className="px-4 py-2.5 text-sm text-right text-text-muted">
                      {s.cost_per_spool != null ? `$${s.cost_per_spool.toFixed(2)}` : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => showHistory(s.id)} className="text-text-muted hover:text-primary cursor-pointer p-1" title="View history">
                          <History size={14} />
                        </button>
                        <button onClick={() => startEdit(s)} className="text-text-muted hover:text-primary cursor-pointer p-1">
                          <Edit size={14} />
                        </button>
                        <button onClick={() => handleDelete(s.id)} className="text-text-muted hover:text-danger cursor-pointer p-1">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Inventory value summary */}
      {spools.length > 0 && (
        <div className="mt-4 flex items-center gap-6 text-sm text-text-muted">
          <span className="flex items-center gap-1">
            <Package size={14} />
            Total spools: {spools.reduce((sum, s) => sum + s.quantity_on_hand, 0)}
          </span>
          <span>
            Inventory value: ${spools.reduce((sum, s) => sum + (s.cost_per_spool ?? 0) * s.quantity_on_hand, 0).toFixed(2)}
          </span>
          <span>{lowStockCount} low stock</span>
        </div>
      )}

      </>}

      {/* Adjustment Reason Modal */}
      {adjustModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-xl border border-border p-5 w-80 shadow-lg">
            <h3 className="font-semibold text-sm mb-3">
              {adjustModal.delta > 0 ? "Add Stock" : "Remove Stock"} ({adjustModal.delta > 0 ? "+" : ""}{adjustModal.delta})
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Reason</label>
                <select
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm cursor-pointer"
                >
                  {adjustModal.delta > 0 ? (
                    <>
                      <option value="received_shipment">Received Shipment</option>
                      <option value="return">Customer Return</option>
                      <option value="correction">Inventory Count Correction</option>
                      <option value="manual_adjustment">Other</option>
                    </>
                  ) : (
                    <>
                      <option value="manual_adjustment">Manual Adjustment</option>
                      <option value="waste_breakage">Waste / Breakage</option>
                      <option value="correction">Inventory Count Correction</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Notes (optional)</label>
                <input
                  type="text"
                  value={adjustNotes}
                  onChange={(e) => setAdjustNotes(e.target.value)}
                  placeholder="e.g., Order from supplier..."
                  className="w-full border border-border rounded px-2 py-1.5 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button onClick={() => setAdjustModal(null)} className="px-3 py-1.5 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer">Cancel</button>
                <button onClick={confirmAdjust} className="bg-primary text-white px-3 py-1.5 rounded-lg text-sm hover:bg-primary-hover cursor-pointer">Confirm</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyModal !== null && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-xl border border-border p-5 w-[500px] max-h-[70vh] shadow-lg flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-sm">
                Stock History — {spools.find(s => s.id === historyModal)?.color_name}
              </h3>
              <button onClick={() => setHistoryModal(null)} className="text-text-muted hover:text-text cursor-pointer">&times;</button>
            </div>
            <div className="overflow-y-auto flex-1">
              {historyData.length === 0 ? (
                <p className="text-sm text-text-muted text-center py-6">No history yet</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-text-muted uppercase border-b border-border">
                      <th className="py-1.5 pr-2">Date</th>
                      <th className="py-1.5 pr-2">Type</th>
                      <th className="py-1.5 pr-2 text-right">Change</th>
                      <th className="py-1.5 pr-2 text-right">After</th>
                      <th className="py-1.5">Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyData.map((tx) => (
                      <tr key={tx.id} className="border-t border-border/50">
                        <td className="py-1.5 pr-2 text-text-muted whitespace-nowrap">
                          {new Date(tx.created_at).toLocaleDateString()}
                        </td>
                        <td className="py-1.5 pr-2 capitalize">
                          {tx.transaction_type.replace(/_/g, " ")}
                        </td>
                        <td className={`py-1.5 pr-2 text-right font-mono ${tx.quantity_change > 0 ? "text-success" : "text-danger"}`}>
                          {tx.quantity_change > 0 ? "+" : ""}{tx.quantity_change}
                        </td>
                        <td className="py-1.5 pr-2 text-right font-mono">{tx.quantity_after}</td>
                        <td className="py-1.5 text-text-muted truncate max-w-[120px]">
                          {tx.order_number ? `Order ${tx.order_number}` : tx.notes || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Supply Adjustment Modal */}
      {supplyAdjustModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-xl border border-border p-5 w-80 shadow-lg">
            <h3 className="font-semibold text-sm mb-3">
              {supplyAdjustModal.delta > 0 ? "Add Stock" : "Remove Stock"}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Quantity</label>
                <input type="number" min={1} value={supplyAdjustQuantity}
                  onChange={(e) => setSupplyAdjustQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Reason</label>
                <select value={supplyAdjustReason} onChange={(e) => setSupplyAdjustReason(e.target.value)}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm cursor-pointer">
                  {supplyAdjustModal.delta > 0 ? (
                    <>
                      <option value="received_shipment">Received Shipment</option>
                      <option value="return">Return</option>
                      <option value="correction">Inventory Count Correction</option>
                      <option value="manual_adjustment">Other</option>
                    </>
                  ) : (
                    <>
                      <option value="manual_adjustment">Manual Adjustment</option>
                      <option value="waste_breakage">Waste / Breakage</option>
                      <option value="correction">Inventory Count Correction</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Notes (optional)</label>
                <input type="text" value={supplyAdjustNotes} onChange={(e) => setSupplyAdjustNotes(e.target.value)}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm" />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button onClick={() => setSupplyAdjustModal(null)} className="px-3 py-1.5 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer">Cancel</button>
                <button onClick={confirmSupplyAdjust} className="bg-primary text-white px-3 py-1.5 rounded-lg text-sm hover:bg-primary-hover cursor-pointer">Confirm</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Supply History Modal */}
      {supplyHistoryModal !== null && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface rounded-xl border border-border p-5 w-[500px] max-h-[70vh] shadow-lg flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-sm">
                Stock History — {supplies.find(s => s.id === supplyHistoryModal)?.name}
              </h3>
              <button onClick={() => setSupplyHistoryModal(null)} className="text-text-muted hover:text-text cursor-pointer">&times;</button>
            </div>
            <div className="overflow-y-auto flex-1">
              {supplyHistoryData.length === 0 ? (
                <p className="text-sm text-text-muted text-center py-6">No history yet</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-text-muted uppercase border-b border-border">
                      <th className="py-1.5 pr-2">Date</th>
                      <th className="py-1.5 pr-2">Type</th>
                      <th className="py-1.5 pr-2 text-right">Change</th>
                      <th className="py-1.5 pr-2 text-right">After</th>
                      <th className="py-1.5">Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {supplyHistoryData.map((tx) => (
                      <tr key={tx.id} className="border-t border-border/50">
                        <td className="py-1.5 pr-2 text-text-muted whitespace-nowrap">
                          {new Date(tx.created_at).toLocaleDateString()}
                        </td>
                        <td className="py-1.5 pr-2 capitalize">{tx.transaction_type.replace(/_/g, " ")}</td>
                        <td className={`py-1.5 pr-2 text-right font-mono ${tx.quantity_change > 0 ? "text-success" : "text-danger"}`}>
                          {tx.quantity_change > 0 ? "+" : ""}{tx.quantity_change}
                        </td>
                        <td className="py-1.5 pr-2 text-right font-mono">{tx.quantity_after}</td>
                        <td className="py-1.5 text-text-muted truncate max-w-[120px]">{tx.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
