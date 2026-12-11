import { useEffect, useState, useRef } from "react";
import { useConfirm } from "../components/ConfirmDialog";
import EmptyState from "../components/EmptyState";
import {
  Plus,
  Search,
  Trash2,
  ChevronDown,
  ChevronRight,
  Package,
  PackageCheck,
  ClipboardList,
  X,
} from "lucide-react";
import LoadingSpinner from "../components/LoadingSpinner";
import {
  purchaseOrderRepo,
  threadSpoolRepo,
  supplyRepo,
  inventoryTxRepo,
} from "../lib/repositories";
import type {
  POStatus,
  PurchaseOrder,
  POItemWithDetails,
  POListItem,
} from "../lib/repositories/purchaseOrderRepository";
import type { Spool } from "../lib/repositories/threadSpoolRepository";
import type { Supply } from "../lib/repositories/supplyRepository";
import { useToast } from "../components/Toast";

const statusColors: Record<string, string> = {
  draft: "bg-gray-100 text-gray-700",
  ordered: "bg-blue-100 text-blue-700",
  partial: "bg-yellow-100 text-yellow-700",
  received: "bg-green-100 text-green-700",
  cancelled: "bg-red-100 text-red-700",
};

const statusOptions: POStatus[] = [
  "draft",
  "ordered",
  "partial",
  "received",
  "cancelled",
];

type FilterTab = "all" | "active" | "received" | "cancelled";

interface PickerItem {
  id: number;
  label: string;
  brand: string | null;
  type: "thread" | "supply";
  hex_color?: string | null;
}

function generatePONumber(): string {
  const now = new Date();
  const year = now.getFullYear();
  const seq = String(Math.floor(Math.random() * 999) + 1).padStart(3, "0");
  return `PO-${year}-${seq}`;
}

const emptyForm = {
  po_number: "",
  supplier: "",
  status: "draft" as POStatus,
  order_date: "",
  expected_date: "",
  notes: "",
};

export function PurchaseOrders() {
  const { addToast } = useToast();
  const confirm = useConfirm();

  // List state
  const [orders, setOrders] = useState<POListItem[]>([]);
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [searchTerm, setSearchTerm] = useState("");

  // Expanded row / detail state
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [expandedItems, setExpandedItems] = useState<POItemWithDetails[]>([]);

  // New PO form
  const [showNewForm, setShowNewForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [editingPO, setEditingPO] = useState<PurchaseOrder | null>(null);

  // Item picker
  const [pickerItems, setPickerItems] = useState<PickerItem[]>([]);
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [addQty, setAddQty] = useState("1");
  const [addCost, setAddCost] = useState("");
  const pickerRef = useRef<HTMLDivElement>(null);

  // Reorder list modal
  const [reorderList, setReorderList] = useState<
    Awaited<ReturnType<typeof purchaseOrderRepo.generateReorderList>> | null
  >(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([loadOrders(), loadPickerItems()]).finally(() => setLoading(false));
  }, []);

  // Close picker on outside click
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  async function loadOrders() {
    const rows = await purchaseOrderRepo.getAll();
    setOrders(rows);
  }

  async function loadPickerItems() {
    const [spools, supplies] = await Promise.all([
      threadSpoolRepo.getAll(),
      supplyRepo.getAll(),
    ]);
    const items: PickerItem[] = [
      ...spools.map((s: Spool) => ({
        id: s.id,
        label: `${s.color_name} (${s.color_code})`,
        brand: s.thread_brand,
        type: "thread" as const,
        hex_color: s.hex_color,
      })),
      ...supplies.map((s: Supply) => ({
        id: s.id,
        label: s.name,
        brand: s.brand,
        type: "supply" as const,
      })),
    ];
    setPickerItems(items);
  }

  async function loadItems(poId: number) {
    const items = await purchaseOrderRepo.getItems(poId);
    setExpandedItems(items);
  }

  // --- Filtering ---
  const filtered = orders.filter((po) => {
    if (filterTab === "active" && !["draft", "ordered", "partial"].includes(po.status)) return false;
    if (filterTab === "received" && po.status !== "received") return false;
    if (filterTab === "cancelled" && po.status !== "cancelled") return false;

    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      return (
        po.po_number.toLowerCase().includes(term) ||
        po.supplier.toLowerCase().includes(term)
      );
    }
    return true;
  });

  // --- CRUD handlers ---

  function openNewForm() {
    setForm({ ...emptyForm, po_number: generatePONumber() });
    setEditingPO(null);
    setShowNewForm(true);
    setExpandedId(null);
  }

  async function openEditForm(po: POListItem) {
    const full = await purchaseOrderRepo.getById(po.id);
    if (!full) return;
    setEditingPO(full);
    setForm({
      po_number: full.po_number,
      supplier: full.supplier,
      status: full.status,
      order_date: full.order_date || "",
      expected_date: full.expected_date || "",
      notes: full.notes || "",
    });
    setShowNewForm(true);
    await toggleExpand(po.id);
  }

  async function savePO() {
    if (!form.po_number.trim() || !form.supplier.trim()) {
      addToast("error", "PO number and supplier are required.");
      return;
    }
    try {
      if (editingPO) {
        // Compute total cost from items
        const totalCost = expandedItems.reduce(
          (sum, item) => sum + (item.unit_cost || 0) * item.quantity_ordered,
          0
        );
        await purchaseOrderRepo.update(editingPO.id, {
          po_number: form.po_number,
          supplier: form.supplier,
          status: form.status,
          order_date: form.order_date || null,
          expected_date: form.expected_date || null,
          notes: form.notes || null,
          total_cost: totalCost,
        });
        addToast("success", "Purchase order updated.");
      } else {
        const { lastInsertId } = await purchaseOrderRepo.create({
          po_number: form.po_number,
          supplier: form.supplier,
          status: form.status,
          order_date: form.order_date || null,
          expected_date: form.expected_date || null,
          notes: form.notes || null,
        });
        addToast("success", "Purchase order created.");
        // Expand the new PO
        setExpandedId(lastInsertId);
        setExpandedItems([]);
        setEditingPO(
          (await purchaseOrderRepo.getById(lastInsertId)) || null
        );
      }
      await loadOrders();
    } catch (err: any) {
      addToast("error", err.message || "Failed to save PO.");
    }
  }

  async function deletePO(id: number) {
    if (!(await confirm({ title: "Delete purchase order?", message: "This purchase order and all its items will be permanently removed.", confirmLabel: "Delete", variant: "danger" }))) return;
    try {
      await purchaseOrderRepo.remove(id);
      addToast("success", "Purchase order deleted.");
      if (expandedId === id) {
        setExpandedId(null);
        setExpandedItems([]);
        setShowNewForm(false);
        setEditingPO(null);
      }
      await loadOrders();
    } catch (err: any) {
      addToast("error", err.message || "Failed to delete PO.");
    }
  }

  async function toggleExpand(poId: number) {
    if (expandedId === poId) {
      setExpandedId(null);
      setExpandedItems([]);
      return;
    }
    setExpandedId(poId);
    await loadItems(poId);
  }

  // --- Item CRUD ---

  async function addItemToPO(item: PickerItem) {
    if (!editingPO) return;
    const qty = parseInt(addQty) || 1;
    const cost = addCost ? parseFloat(addCost) : undefined;
    try {
      await purchaseOrderRepo.addItem(editingPO.id, {
        thread_spool_id: item.type === "thread" ? item.id : null,
        supply_id: item.type === "supply" ? item.id : null,
        quantity_ordered: qty,
        unit_cost: cost ?? null,
      });
      setPickerOpen(false);
      setPickerSearch("");
      setAddQty("1");
      setAddCost("");
      await loadItems(editingPO.id);
      await loadOrders();
      addToast("success", `Added ${item.label} to PO.`);
    } catch (err: any) {
      addToast("error", err.message || "Failed to add item.");
    }
  }

  async function removeItem(itemId: number) {
    if (!editingPO) return;
    try {
      await purchaseOrderRepo.deleteItem(itemId);
      await loadItems(editingPO.id);
      await loadOrders();
    } catch (err: any) {
      addToast("error", err.message || "Failed to remove item.");
    }
  }

  /** Get the PO number for the currently expanded row (used for inventory notes). */
  function getExpandedPONumber(): string {
    const po = orders.find((o) => o.id === expandedId);
    return po?.po_number || "PO";
  }

  async function updateReceived(item: POItemWithDetails, qty: number) {
    if (!expandedId) return;
    const poNumber = getExpandedPONumber();
    try {
      await purchaseOrderRepo.updateItemReceived(item.id, qty);
      // Also update actual stock
      const diff = qty - item.quantity_received;
      if (diff !== 0) {
        if (item.thread_spool_id) {
          await inventoryTxRepo.logThreadTransaction({
            thread_spool_id: item.thread_spool_id,
            transaction_type: "received_shipment",
            quantity_change: diff,
            notes: poNumber,
          });
        } else if (item.supply_id) {
          await inventoryTxRepo.logSupplyTransaction({
            supply_id: item.supply_id,
            transaction_type: "received_shipment",
            quantity_change: diff,
            notes: poNumber,
          });
        }
      }
      // Auto-detect if PO is now fully or partially received
      await autoUpdatePOStatus(expandedId);
      await loadItems(expandedId);
      await loadOrders();
    } catch (err: any) {
      addToast("error", err.message || "Failed to update received quantity.");
    }
  }

  async function receiveAll() {
    if (!expandedId) return;
    const poNumber = getExpandedPONumber();
    const unreceived = expandedItems.filter(
      (i) => i.quantity_received < i.quantity_ordered
    );
    if (unreceived.length === 0) return;

    const ok = await confirm({
      title: "Receive all items?",
      message: `Mark all ${unreceived.length} remaining item(s) as fully received and update stock?`,
      confirmLabel: "Receive All",
    });
    if (!ok) return;

    try {
      for (const item of unreceived) {
        const diff = item.quantity_ordered - item.quantity_received;
        await purchaseOrderRepo.updateItemReceived(
          item.id,
          item.quantity_ordered
        );
        if (item.thread_spool_id) {
          await inventoryTxRepo.logThreadTransaction({
            thread_spool_id: item.thread_spool_id,
            transaction_type: "received_shipment",
            quantity_change: diff,
            notes: poNumber,
          });
        } else if (item.supply_id) {
          await inventoryTxRepo.logSupplyTransaction({
            supply_id: item.supply_id,
            transaction_type: "received_shipment",
            quantity_change: diff,
            notes: poNumber,
          });
        }
      }
      await purchaseOrderRepo.updateStatus(expandedId, "received");
      if (editingPO && editingPO.id === expandedId) {
        setForm((f) => ({ ...f, status: "received" }));
        setEditingPO({ ...editingPO, status: "received" });
      }
      await loadItems(expandedId);
      await loadOrders();
      addToast("success", "All items marked as received and stock updated.");
    } catch (err: any) {
      addToast("error", err.message || "Failed to receive all items.");
    }
  }

  /** Auto-set PO status to "received" or "partial" based on item quantities. */
  async function autoUpdatePOStatus(poId: number) {
    const items = await purchaseOrderRepo.getItems(poId);
    if (items.length === 0) return;
    const allReceived = items.every(
      (i) => i.quantity_received >= i.quantity_ordered
    );
    const someReceived = items.some((i) => i.quantity_received > 0);
    const newStatus: POStatus = allReceived
      ? "received"
      : someReceived
        ? "partial"
        : "ordered";
    const current = orders.find((o) => o.id === poId);
    if (
      current &&
      current.status !== "cancelled" &&
      current.status !== "draft" &&
      current.status !== newStatus
    ) {
      await purchaseOrderRepo.updateStatus(poId, newStatus);
      if (editingPO && editingPO.id === poId) {
        setForm((f) => ({ ...f, status: newStatus }));
        setEditingPO({ ...editingPO, status: newStatus });
      }
    }
  }

  // --- Reorder list ---

  async function openReorderList() {
    try {
      const list = await purchaseOrderRepo.generateReorderList();
      setReorderList(list);
    } catch (err: any) {
      addToast("error", err.message || "Failed to generate reorder list.");
    }
  }

  async function createPOFromReorder() {
    if (!reorderList || reorderList.length === 0) return;
    try {
      // Group by supplier
      const supplierMap = new Map<string, typeof reorderList>();
      for (const item of reorderList) {
        const supplier = item.supplier || "Unknown";
        if (!supplierMap.has(supplier)) supplierMap.set(supplier, []);
        supplierMap.get(supplier)!.push(item);
      }

      for (const [supplier, items] of supplierMap) {
        const poNumber = generatePONumber();
        const { lastInsertId } = await purchaseOrderRepo.create({
          po_number: poNumber,
          supplier,
          status: "draft",
          order_date: new Date().toISOString().split("T")[0],
          notes: "Auto-generated from reorder list",
        });
        for (const item of items) {
          await purchaseOrderRepo.addItem(lastInsertId, {
            thread_spool_id: item.thread_spool_id,
            quantity_ordered: item.suggested_quantity,
            unit_cost: item.cost_per_spool ?? null,
          });
        }
      }

      setReorderList(null);
      await loadOrders();
      addToast("success", "Purchase orders created from reorder list.");
    } catch (err: any) {
      addToast("error", err.message || "Failed to create PO from reorder list.");
    }
  }

  // --- Picker filtering ---
  const filteredPickerItems = pickerItems.filter((item) => {
    if (!pickerSearch) return true;
    const term = pickerSearch.toLowerCase();
    return (
      item.label.toLowerCase().includes(term) ||
      (item.brand || "").toLowerCase().includes(term) ||
      item.type.toLowerCase().includes(term)
    );
  });

  // --- Render ---

  const tabs: { key: FilterTab; label: string }[] = [
    { key: "all", label: "All" },
    { key: "active", label: "Active" },
    { key: "received", label: "Received" },
    { key: "cancelled", label: "Cancelled" },
  ];

  if (loading) return <LoadingSpinner message="Loading purchase orders..." />;

  return (
    <div className="p-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Purchase Orders</h1>
        <div className="flex items-center gap-2">
          <button
            onClick={openReorderList}
            className="flex items-center gap-2 border border-border text-text px-4 py-2 rounded-lg hover:bg-surface-alt transition-colors text-sm font-medium cursor-pointer"
          >
            <ClipboardList size={16} />
            Generate Reorder List
          </button>
          <button
            onClick={openNewForm}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium cursor-pointer"
          >
            <Plus size={16} />
            New PO
          </button>
        </div>
      </div>

      {/* Filter tabs */}
      <div className="flex items-center gap-1 mb-4 border-b border-border">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setFilterTab(tab.key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              filterTab === tab.key
                ? "border-primary text-primary"
                : "border-transparent text-text-muted hover:text-text"
            }`}
          >
            {tab.label}
          </button>
        ))}
        <div className="flex-1" />
        <div className="relative mb-1">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
          />
          <input
            type="text"
            placeholder="Search POs..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9 pr-4 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* New PO form */}
      {showNewForm && !editingPO && (
        <div className="bg-surface rounded-lg border border-border p-4 mb-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-lg">New Purchase Order</h2>
            <button
              onClick={() => setShowNewForm(false)}
              className="text-text-muted hover:text-text cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-text-muted block mb-1">
                PO Number
              </label>
              <input
                value={form.po_number}
                onChange={(e) =>
                  setForm((f) => ({ ...f, po_number: e.target.value }))
                }
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="text-xs text-text-muted block mb-1">
                Supplier
              </label>
              <input
                value={form.supplier}
                onChange={(e) =>
                  setForm((f) => ({ ...f, supplier: e.target.value }))
                }
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="text-xs text-text-muted block mb-1">
                Status
              </label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    status: e.target.value as POStatus,
                  }))
                }
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer"
              >
                {statusOptions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs text-text-muted block mb-1">
                Order Date
              </label>
              <input
                type="date"
                value={form.order_date}
                onChange={(e) =>
                  setForm((f) => ({ ...f, order_date: e.target.value }))
                }
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="text-xs text-text-muted block mb-1">
                Expected Date
              </label>
              <input
                type="date"
                value={form.expected_date}
                onChange={(e) =>
                  setForm((f) => ({ ...f, expected_date: e.target.value }))
                }
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="text-xs text-text-muted block mb-1">
                Notes
              </label>
              <input
                value={form.notes}
                onChange={(e) =>
                  setForm((f) => ({ ...f, notes: e.target.value }))
                }
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button
              onClick={() => setShowNewForm(false)}
              className="px-4 py-2 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={savePO}
              className="px-4 py-2 text-sm bg-primary text-white rounded-lg hover:bg-primary-hover cursor-pointer"
            >
              Create PO
            </button>
          </div>
        </div>
      )}

      {/* PO Table */}
      <div className="bg-surface rounded-lg border border-border overflow-hidden">
        {filtered.length === 0 ? (
          orders.length === 0 ? (
            <EmptyState icon={Package} title="No purchase orders yet" description="Create one to track supply orders from vendors." />
          ) : (
            <EmptyState title="No purchase orders match your filters" />
          )
        ) : (
          <table className="w-full">
            <thead>
              <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                <th className="px-4 py-2.5 w-8"></th>
                <th className="px-4 py-2.5">PO #</th>
                <th className="px-4 py-2.5">Supplier</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Order Date</th>
                <th className="px-4 py-2.5">Expected</th>
                <th className="px-4 py-2.5 text-center">Items</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((po) => (
                <>
                  <tr
                    key={po.id}
                    className="border-t border-border hover:bg-surface-alt cursor-pointer"
                    onClick={() => toggleExpand(po.id)}
                  >
                    <td className="px-4 py-2.5 text-text-muted">
                      {expandedId === po.id ? (
                        <ChevronDown size={16} />
                      ) : (
                        <ChevronRight size={16} />
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-sm font-medium text-primary">
                      {po.po_number}
                    </td>
                    <td className="px-4 py-2.5 text-sm">{po.supplier}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          statusColors[po.status] || ""
                        }`}
                      >
                        {po.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-text-muted">
                      {po.order_date || "\u2014"}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-text-muted">
                      {po.expected_date || "\u2014"}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-center">
                      {po.items_received}/{po.item_count}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-right">
                      {po.total_cost > 0
                        ? `$${po.total_cost.toFixed(2)}`
                        : "\u2014"}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditForm(po);
                        }}
                        className="text-text-muted hover:text-primary text-xs mr-2 cursor-pointer"
                        title="Edit"
                      >
                        Edit
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deletePO(po.id);
                        }}
                        className="text-text-muted hover:text-red-600 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>

                  {/* Expanded detail row */}
                  {expandedId === po.id && (
                    <tr key={`${po.id}-detail`}>
                      <td colSpan={9} className="bg-surface-alt px-6 py-4">
                        {/* Edit form when editing */}
                        {editingPO && editingPO.id === po.id && showNewForm && (
                          <div className="mb-4 p-4 bg-surface rounded-lg border border-border">
                            <h3 className="font-semibold text-sm mb-3">
                              Edit PO Details
                            </h3>
                            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                              <div>
                                <label className="text-xs text-text-muted block mb-1">
                                  PO Number
                                </label>
                                <input
                                  value={form.po_number}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      po_number: e.target.value,
                                    }))
                                  }
                                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                                />
                              </div>
                              <div>
                                <label className="text-xs text-text-muted block mb-1">
                                  Supplier
                                </label>
                                <input
                                  value={form.supplier}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      supplier: e.target.value,
                                    }))
                                  }
                                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                                />
                              </div>
                              <div>
                                <label className="text-xs text-text-muted block mb-1">
                                  Status
                                </label>
                                <select
                                  value={form.status}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      status: e.target.value as POStatus,
                                    }))
                                  }
                                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer"
                                >
                                  {statusOptions.map((s) => (
                                    <option key={s} value={s}>
                                      {s}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="text-xs text-text-muted block mb-1">
                                  Order Date
                                </label>
                                <input
                                  type="date"
                                  value={form.order_date}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      order_date: e.target.value,
                                    }))
                                  }
                                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                                />
                              </div>
                              <div>
                                <label className="text-xs text-text-muted block mb-1">
                                  Expected Date
                                </label>
                                <input
                                  type="date"
                                  value={form.expected_date}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      expected_date: e.target.value,
                                    }))
                                  }
                                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                                />
                              </div>
                              <div>
                                <label className="text-xs text-text-muted block mb-1">
                                  Notes
                                </label>
                                <input
                                  value={form.notes}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      notes: e.target.value,
                                    }))
                                  }
                                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                                />
                              </div>
                            </div>
                            <div className="flex justify-end gap-2 mt-3">
                              <button
                                onClick={() => {
                                  setShowNewForm(false);
                                  setEditingPO(null);
                                }}
                                className="px-4 py-2 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                onClick={savePO}
                                className="px-4 py-2 text-sm bg-primary text-white rounded-lg hover:bg-primary-hover cursor-pointer"
                              >
                                Save Changes
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Items table */}
                        <div className="flex items-center justify-between mb-2">
                          <h3 className="font-semibold text-sm">
                            Items ({expandedItems.length})
                          </h3>
                          {po.status !== "received" &&
                            po.status !== "cancelled" &&
                            expandedItems.length > 0 && (
                              <button
                                onClick={receiveAll}
                                className="flex items-center gap-1 text-xs bg-green-600 text-white px-3 py-1.5 rounded-lg hover:bg-green-700 cursor-pointer"
                              >
                                <PackageCheck size={14} />
                                Receive All
                              </button>
                            )}
                        </div>

                        {expandedItems.length === 0 ? (
                          <p className="text-sm text-text-muted py-4">
                            No items added yet.
                          </p>
                        ) : (
                          <table className="w-full mb-3">
                            <thead>
                              <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                                <th className="px-3 py-2">Item</th>
                                <th className="px-3 py-2">Type</th>
                                <th className="px-3 py-2 text-center">
                                  Qty Ordered
                                </th>
                                <th className="px-3 py-2 text-center">
                                  Qty Received
                                </th>
                                <th className="px-3 py-2 text-right">
                                  Unit Cost
                                </th>
                                <th className="px-3 py-2 text-right">
                                  Actions
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {expandedItems.map((item) => (
                                <tr
                                  key={item.id}
                                  className="border-t border-border"
                                >
                                  <td className="px-3 py-2 text-sm">
                                    <div className="flex items-center gap-2">
                                      {item.item_type === "thread" && (
                                        <span
                                          className="inline-block w-3 h-3 rounded-full border border-border"
                                          style={{
                                            backgroundColor:
                                              (pickerItems.find(
                                                (p) =>
                                                  p.type === "thread" &&
                                                  p.id ===
                                                    item.thread_spool_id
                                              )?.hex_color as string) ||
                                              "#ccc",
                                          }}
                                        />
                                      )}
                                      <span>
                                        {item.item_name || "Unknown"}
                                        {item.item_brand && (
                                          <span className="text-text-muted ml-1">
                                            ({item.item_brand})
                                          </span>
                                        )}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2">
                                    <span
                                      className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                                        item.item_type === "thread"
                                          ? "bg-purple-100 text-purple-700"
                                          : "bg-orange-100 text-orange-700"
                                      }`}
                                    >
                                      {item.item_type}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-sm text-center">
                                    {item.quantity_ordered}
                                  </td>
                                  <td className="px-3 py-2 text-center">
                                    {po.status !== "received" &&
                                    po.status !== "cancelled" ? (
                                      <input
                                        type="number"
                                        min={0}
                                        max={item.quantity_ordered}
                                        value={item.quantity_received}
                                        onChange={(e) =>
                                          updateReceived(
                                            item,
                                            parseInt(e.target.value) || 0
                                          )
                                        }
                                        className="w-16 border border-border rounded px-2 py-1 text-sm text-center outline-none focus:border-primary"
                                      />
                                    ) : (
                                      <span className="text-sm">
                                        {item.quantity_received}
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-sm text-right">
                                    {item.unit_cost != null
                                      ? `$${item.unit_cost.toFixed(2)}`
                                      : "\u2014"}
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    {editingPO && editingPO.id === po.id && (
                                      <button
                                        onClick={() => removeItem(item.id)}
                                        className="text-text-muted hover:text-red-600 cursor-pointer"
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}

                        {/* Add item row */}
                        {editingPO &&
                          editingPO.id === po.id &&
                          po.status !== "received" &&
                          po.status !== "cancelled" && (
                            <div className="flex items-end gap-2 mt-2">
                              <div className="flex-1 relative" ref={pickerRef}>
                                <label className="text-xs text-text-muted block mb-1">
                                  Add Item
                                </label>
                                <div className="relative">
                                  <Search
                                    size={14}
                                    className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
                                  />
                                  <input
                                    type="text"
                                    placeholder="Search threads & supplies..."
                                    value={pickerSearch}
                                    onChange={(e) => {
                                      setPickerSearch(e.target.value);
                                      setPickerOpen(true);
                                    }}
                                    onFocus={() => setPickerOpen(true)}
                                    className="w-full pl-8 pr-4 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
                                  />
                                </div>
                                {pickerOpen && (
                                  <div className="absolute z-10 mt-1 w-full max-h-48 overflow-y-auto bg-surface border border-border rounded-lg shadow-lg">
                                    {filteredPickerItems.length === 0 ? (
                                      <div className="px-3 py-2 text-sm text-text-muted">
                                        No items found
                                      </div>
                                    ) : (
                                      filteredPickerItems
                                        .slice(0, 50)
                                        .map((item) => (
                                          <button
                                            key={`${item.type}-${item.id}`}
                                            onClick={() => addItemToPO(item)}
                                            className="w-full text-left px-3 py-2 text-sm hover:bg-surface-alt flex items-center gap-2 cursor-pointer"
                                          >
                                            {item.type === "thread" &&
                                              item.hex_color && (
                                                <span
                                                  className="inline-block w-3 h-3 rounded-full border border-border flex-shrink-0"
                                                  style={{
                                                    backgroundColor:
                                                      item.hex_color,
                                                  }}
                                                />
                                              )}
                                            {item.type === "supply" && (
                                              <Package
                                                size={12}
                                                className="text-text-muted flex-shrink-0"
                                              />
                                            )}
                                            <span className="truncate">
                                              {item.label}
                                            </span>
                                            {item.brand && (
                                              <span className="text-text-muted text-xs ml-auto flex-shrink-0">
                                                {item.brand}
                                              </span>
                                            )}
                                            <span
                                              className={`text-xs px-1.5 py-0.5 rounded-full font-medium flex-shrink-0 ${
                                                item.type === "thread"
                                                  ? "bg-purple-100 text-purple-700"
                                                  : "bg-orange-100 text-orange-700"
                                              }`}
                                            >
                                              {item.type}
                                            </span>
                                          </button>
                                        ))
                                    )}
                                  </div>
                                )}
                              </div>
                              <div>
                                <label className="text-xs text-text-muted block mb-1">
                                  Qty
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  value={addQty}
                                  onChange={(e) => setAddQty(e.target.value)}
                                  className="w-20 border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                                />
                              </div>
                              <div>
                                <label className="text-xs text-text-muted block mb-1">
                                  Unit Cost
                                </label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  placeholder="$"
                                  value={addCost}
                                  onChange={(e) => setAddCost(e.target.value)}
                                  className="w-24 border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                                />
                              </div>
                            </div>
                          )}
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Reorder List Modal */}
      {reorderList !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-surface rounded-lg border border-border shadow-xl max-w-2xl w-full mx-4 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-border">
              <h2 className="text-lg font-semibold">Reorder List</h2>
              <button
                onClick={() => setReorderList(null)}
                className="text-text-muted hover:text-text cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              {reorderList.length === 0 ? (
                <p className="text-sm text-text-muted text-center py-8">
                  All thread stock levels are above minimums. Nothing to
                  reorder.
                </p>
              ) : (
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                      <th className="px-3 py-2">Thread</th>
                      <th className="px-3 py-2">Brand</th>
                      <th className="px-3 py-2 text-center">On Hand</th>
                      <th className="px-3 py-2 text-center">Min</th>
                      <th className="px-3 py-2 text-center">Suggested Qty</th>
                      <th className="px-3 py-2 text-right">Cost</th>
                      <th className="px-3 py-2">Supplier</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reorderList.map((item) => (
                      <tr
                        key={item.thread_spool_id}
                        className="border-t border-border"
                      >
                        <td className="px-3 py-2 text-sm">
                          {item.color_name}{" "}
                          <span className="text-text-muted">
                            ({item.color_code})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-sm">
                          {item.thread_brand}
                        </td>
                        <td className="px-3 py-2 text-sm text-center text-red-600 font-medium">
                          {item.quantity_on_hand}
                        </td>
                        <td className="px-3 py-2 text-sm text-center">
                          {item.minimum_stock}
                        </td>
                        <td className="px-3 py-2 text-sm text-center font-medium">
                          {item.suggested_quantity}
                        </td>
                        <td className="px-3 py-2 text-sm text-right">
                          {item.cost_per_spool != null
                            ? `$${item.cost_per_spool.toFixed(2)}`
                            : "\u2014"}
                        </td>
                        <td className="px-3 py-2 text-sm text-text-muted">
                          {item.supplier || "\u2014"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="flex justify-end gap-2 p-4 border-t border-border">
              <button
                onClick={() => setReorderList(null)}
                className="px-4 py-2 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer"
              >
                Close
              </button>
              {reorderList.length > 0 && (
                <button
                  onClick={createPOFromReorder}
                  className="px-4 py-2 text-sm bg-primary text-white rounded-lg hover:bg-primary-hover cursor-pointer"
                >
                  Create PO(s) from List
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
