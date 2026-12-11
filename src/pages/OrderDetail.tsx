import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Edit, Palette, Trash2, Plus, Save, X, DollarSign, Printer, RotateCcw, CheckCircle, AlertTriangle, XCircle, Mail, Bot, Ribbon, Package, Receipt, Globe } from "lucide-react";
import { orderRepo, designRepo, settingsRepo, jobExpenseRepo, portalRepo } from "../lib/repositories";
import { orderStatusColors as statusColors } from "../lib/statusColors";
import { getDesignThumbnailMap } from "../lib/images";
import { Thumbnail } from "../components/Thumbnail";
import { StatusConfirm, useStatusConfirm } from "../components/StatusConfirm";
import { StatusHistory } from "../components/StatusHistory";
import { logStatusChange } from "../lib/statusLog";
import { sendOrderStatusEmail } from "../lib/email";
import QRCode from "qrcode";

import { useAppStore } from "../lib/store";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmDialog";
import { RoleGate } from "../components/RoleGate";
import { deductForOrder, estimateForOrder } from "../lib/inventoryDeduction";
import type { DeductionResult } from "../lib/inventoryDeduction";
import { inventoryTxRepo } from "../lib/repositories";
import { invoke } from "@tauri-apps/api/core";
import { buildOrderPortalUrl } from "../lib/customerPortalLink";

interface Order {
  id: number;
  order_number: string;
  customer_id: number;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  status: string;
  order_date: string;
  due_date: string | null;
  garment_type: string | null;
  garment_color: string | null;
  garment_brand_style: string | null;
  garment_source: string | null;
  garment_supplier: string | null;
  garment_cost: number | null;
  quantity: number;
  price_per_unit: number | null;
  total_price: number | null;
  rush: number;
  notes: string | null;
  machine_assignment: string | null;
  created_at: string;
}

interface ThreadColor {
  needle_position: number;
  color_name: string;
  color_code: string | null;
  thread_brand: string | null;
  hex_color: string | null;
  quantity_on_hand: number | null;
  minimum_stock: number | null;
}

interface LineItem {
  id: number;
  design_name: string | null;
  design_id: number | null;
  design_version_id: number | null;
  design_file_id: number | null;
  thread_profile_id: number | null;
  placement: string | null;
  quantity: number;
  unit_price: number | null;
  notes: string | null;
  version_label: string | null;
  file_name: string | null;
  profile_name: string | null;
  decoration_type: string | null;
  applique_type: string | null;
  applique_material: string | null;
  description: string | null;
}

interface JobExpense {
  id: number;
  order_id: number;
  description: string;
  category: string;
  quantity: number;
  unit_cost: number;
  total_cost: number;
  supplier: string | null;
  notes: string | null;
  created_at: string;
}

interface DesignOption {
  id: number;
  name: string;
  customer_name: string | null;
}

interface VersionOption {
  id: number;
  design_id: number;
  version_number: number;
  label: string | null;
}

interface FileOption {
  id: number;
  design_version_id: number;
  file_name: string;
  variant_label: string | null;
}

interface ProfileOption {
  id: number;
  design_version_id: number;
  name: string;
}


const placements = ["left chest", "right chest", "center chest", "full back", "upper back", "left sleeve", "right sleeve", "cap front", "cap back", "cap side"];

export function OrderDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const confirm = useConfirm();
  const currentUser = useAppStore((s) => s.currentUser);
  const [order, setOrder] = useState<Order | null>(null);
  const [lineItems, setLineItems] = useState<LineItem[]>([]);

  const [showJobSheet, setShowJobSheet] = useState(false);
  const [threadData, setThreadData] = useState<Record<number, ThreadColor[]>>({});
  const [businessInfo, setBusinessInfo] = useState<Record<string, string>>({});
  const [designThumbnails, setDesignThumbnails] = useState<Record<number, string>>({});
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [qrLinkKind, setQrLinkKind] = useState<"cloud" | "lan" | "none">("none");
  const [_portalLink, setPortalLink] = useState<string | null>(null);
  const [portalCopied, setPortalCopied] = useState(false);

  // Line item form
  const [showLineItemForm, setShowLineItemForm] = useState(false);
  const [editingLineItemId, setEditingLineItemId] = useState<number | null>(null);
  const [designs, setDesigns] = useState<DesignOption[]>([]);
  const [versions, setVersions] = useState<VersionOption[]>([]);
  const [fileOptions, setFileOptions] = useState<FileOption[]>([]);
  const [profileOptions, setProfileOptions] = useState<ProfileOption[]>([]);
  const [lineItemForm, setLineItemForm] = useState({
    design_id: "",
    design_version_id: "",
    design_file_id: "",
    thread_profile_id: "",
    placement: "",
    quantity: "1",
    unit_price: "",
    notes: "",
    decoration_type: "embroidery",
    applique_type: "",
    applique_material: "",
    description: "",
    is_custom: false,
  });

  // Job expenses
  const [expenses, setExpenses] = useState<JobExpense[]>([]);
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<number | null>(null);
  const [expenseForm, setExpenseForm] = useState({
    description: "",
    category: "other",
    quantity: "1",
    unit_cost: "",
    supplier: "",
    notes: "",
  });

  useEffect(() => {
    loadOrder();
  }, [id]);

  async function loadOrder() {
    const row = await orderRepo.getWithCustomer(Number(id));
    setOrder((row as Order) || null);

    const items = await orderRepo.getLineItemsWithDetails(Number(id));
    setLineItems(items as LineItem[]);

    // Load design thumbnails
    const designIds = items.map((i) => i.design_id).filter((id): id is number => id != null);
    if (designIds.length > 0) {
      getDesignThumbnailMap([...new Set(designIds)]).then(setDesignThumbnails);
    }

    // Load thread color data for line items with thread profiles
    const threadMap: Record<number, ThreadColor[]> = {};
    for (const item of items) {
      if (item.thread_profile_id) {
        const colors = await designRepo.getColorsWithInventory(item.thread_profile_id);
        threadData[item.thread_profile_id] = colors;
        threadMap[item.thread_profile_id] = colors;
      }
    }
    setThreadData(threadMap);

    // Load design options for the form
    const designOpts = await designRepo.getOptions();
    setDesigns(designOpts);

    // Load job expenses
    const expenseRows = await jobExpenseRepo.getByOrderId(Number(id));
    setExpenses(expenseRows as JobExpense[]);

    // Load consumption data
    try {
      if (row && (row as Order).status === "completed" || (row as Order).status === "delivered") {
        // Show actual consumption from transaction log
        const txns = await inventoryTxRepo.getForOrder(Number(id));
        if (txns.length > 0) {
          setActualConsumption({
            totalMeters: txns.reduce((sum, t) => sum + (t.meters_consumed ?? 0), 0),
            totalCost: 0, // Could calculate from spool costs
            count: txns.length,
          });
        }
      } else {
        // Show estimated consumption for active orders
        const est = await estimateForOrder(Number(id));
        if (est.deducted.length > 0) {
          setConsumptionData(est);
        }
      }
    } catch {
      // Non-critical
    }
  }

  async function onDesignSelected(designId: string) {
    setLineItemForm((f) => ({ ...f, design_id: designId, design_version_id: "", design_file_id: "", thread_profile_id: "" }));
    if (!designId) {
      setVersions([]);
      setFileOptions([]);
      setProfileOptions([]);
      return;
    }
    const vers = await designRepo.getVersionOptions(Number(designId));
    setVersions(vers);
    setFileOptions([]);
    setProfileOptions([]);
  }

  async function onVersionSelected(versionId: string) {
    setLineItemForm((f) => ({ ...f, design_version_id: versionId, design_file_id: "", thread_profile_id: "" }));
    if (!versionId) {
      setFileOptions([]);
      setProfileOptions([]);
      return;
    }
    const files = await designRepo.getFileOptions(Number(versionId));
    setFileOptions(files);
    const profs = await designRepo.getProfileOptions(Number(versionId));
    setProfileOptions(profs);
  }

  function startAddLineItem(custom = false) {
    setLineItemForm({ design_id: "", design_version_id: "", design_file_id: "", thread_profile_id: "", placement: "", quantity: "1", unit_price: "", notes: "", decoration_type: "embroidery", applique_type: "", applique_material: "", description: "", is_custom: custom });
    setEditingLineItemId(null);
    setShowLineItemForm(true);
  }

  async function startEditLineItem(li: LineItem) {
    const isCustom = !li.design_id && !!li.description;
    setEditingLineItemId(li.id);
    setLineItemForm({
      design_id: li.design_id?.toString() || "",
      design_version_id: li.design_version_id?.toString() || "",
      design_file_id: li.design_file_id?.toString() || "",
      thread_profile_id: li.thread_profile_id?.toString() || "",
      placement: li.placement || "",
      quantity: li.quantity.toString(),
      unit_price: li.unit_price?.toString() || "",
      notes: li.notes || "",
      decoration_type: li.decoration_type || "embroidery",
      applique_type: li.applique_type || "",
      applique_material: li.applique_material || "",
      description: li.description || "",
      is_custom: isCustom,
    });
    // Load cascading options
    if (li.design_id) {
      const vers = await designRepo.getVersionOptions(li.design_id);
      setVersions(vers);
      if (li.design_version_id) {
        const files = await designRepo.getFileOptions(li.design_version_id);
        setFileOptions(files);
        const profs = await designRepo.getProfileOptions(li.design_version_id);
        setProfileOptions(profs);
      }
    }
    setShowLineItemForm(true);
  }

  async function saveLineItem() {
    if (!lineItemForm.is_custom && !lineItemForm.design_id) return;
    if (lineItemForm.is_custom && !lineItemForm.description.trim()) return;

    const isApplique = lineItemForm.decoration_type === "applique" || lineItemForm.decoration_type === "both";
    const lineItemData = {
      order_id: Number(id),
      design_id: lineItemForm.is_custom ? null : Number(lineItemForm.design_id),
      design_version_id: lineItemForm.design_version_id ? Number(lineItemForm.design_version_id) : null,
      design_file_id: lineItemForm.design_file_id ? Number(lineItemForm.design_file_id) : null,
      thread_profile_id: lineItemForm.thread_profile_id ? Number(lineItemForm.thread_profile_id) : null,
      placement: lineItemForm.is_custom ? null : (lineItemForm.placement || null),
      quantity: parseInt(lineItemForm.quantity) || 1,
      unit_price: parseFloat(lineItemForm.unit_price) || null,
      notes: lineItemForm.notes || null,
      decoration_type: lineItemForm.is_custom ? null : (lineItemForm.decoration_type || "embroidery"),
      applique_type: isApplique ? (lineItemForm.applique_type || null) : null,
      applique_material: isApplique ? (lineItemForm.applique_material || null) : null,
      description: lineItemForm.is_custom ? lineItemForm.description.trim() : null,
    };

    if (editingLineItemId) {
      await orderRepo.updateLineItem(editingLineItemId, lineItemData);
    } else {
      await orderRepo.createLineItem(lineItemData);
    }
    setShowLineItemForm(false);
    setEditingLineItemId(null);
    loadOrder();
  }

  async function removeLineItem(lineItemId: number) {
    if (!(await confirm({ title: "Remove item?", message: "This item will be removed from the order.", confirmLabel: "Remove", variant: "danger" }))) return;
    await orderRepo.deleteLineItem(lineItemId);
    loadOrder();
  }

  // --- Expense CRUD ---
  function startAddExpense() {
    setExpenseForm({ description: "", category: "other", quantity: "1", unit_cost: "", supplier: "", notes: "" });
    setEditingExpenseId(null);
    setShowExpenseForm(true);
  }

  function startEditExpense(exp: JobExpense) {
    setEditingExpenseId(exp.id);
    setExpenseForm({
      description: exp.description,
      category: exp.category,
      quantity: exp.quantity.toString(),
      unit_cost: exp.unit_cost.toString(),
      supplier: exp.supplier || "",
      notes: exp.notes || "",
    });
    setShowExpenseForm(true);
  }

  async function saveExpense() {
    if (!expenseForm.description.trim()) return;
    const qty = parseFloat(expenseForm.quantity) || 1;
    const uc = parseFloat(expenseForm.unit_cost) || 0;
    const data = {
      order_id: Number(id),
      description: expenseForm.description.trim(),
      category: expenseForm.category,
      quantity: qty,
      unit_cost: uc,
      total_cost: qty * uc,
      supplier: expenseForm.supplier || null,
      notes: expenseForm.notes || null,
      created_by: currentUser?.id ?? null,
    };
    if (editingExpenseId) {
      await jobExpenseRepo.update(editingExpenseId, data);
    } else {
      await jobExpenseRepo.create(data);
    }
    setShowExpenseForm(false);
    setEditingExpenseId(null);
    loadOrder();
  }

  async function removeExpense(expId: number) {
    if (!(await confirm({ title: "Delete expense?", message: "This expense record will be permanently removed.", confirmLabel: "Delete", variant: "danger" }))) return;
    await jobExpenseRepo.remove(expId);
    loadOrder();
  }

  const [historyKey, setHistoryKey] = useState(0);
  const openAiChat = useAppStore((s) => s.openAiChat);
  const [consumptionData, setConsumptionData] = useState<DeductionResult | null>(null);
  const [actualConsumption, setActualConsumption] = useState<{ totalMeters: number; totalCost: number; count: number } | null>(null);

  async function updateStatus(newStatus: string) {
    if (!order || order.status === newStatus) return;
    await logStatusChange("order", Number(id), order.status, newStatus, currentUser?.id);
    await orderRepo.updateStatus(Number(id), newStatus);

    // Auto-deduct thread inventory when order is completed
    if (newStatus === "completed") {
      try {
        const autoDeduct = await settingsRepo.get("auto_deduct_on_complete");
        if (autoDeduct !== "false") {
          const result = await deductForOrder(Number(id), currentUser?.id);
          if (result.deducted.length > 0) {
            addToast("success", `Thread inventory updated: ${result.deducted.length} color${result.deducted.length !== 1 ? "s" : ""} deducted (~${result.totalMeters.toFixed(0)}m used)`);
          }
          for (const w of result.warnings) {
            addToast("warning", w);
          }
        }
      } catch {
        addToast("error", "Failed to auto-deduct thread inventory — check stock manually");
      }
    }

    setHistoryKey((k) => k + 1);
    loadOrder();
  }

  const statusConfirm = useStatusConfirm(updateStatus);

  async function handleDelete() {
    if (!(await confirm({ title: "Delete order?", message: "It will be moved to Trash and can be recovered later.", confirmLabel: "Delete", variant: "danger" }))) return;
    await orderRepo.deleteLineItemsByOrderId(Number(id));
    await orderRepo.remove(Number(id));
    navigate("/orders", { replace: true });
  }

  async function generatePortalLink() {
    if (!order) return;
    try {
      const token = await portalRepo.getOrCreateOrderToken(order.id);
      const status = await invoke<{ running: boolean; lan_url?: string }>("portal_status");
      if (status.running && status.lan_url) {
        const link = `${status.lan_url}/order/${token}`;
        setPortalLink(link);
        navigator.clipboard.writeText(link);
        setPortalCopied(true);
        setTimeout(() => setPortalCopied(false), 3000);
        addToast("success", "Portal link copied to clipboard");
      } else {
        addToast("warning", "Portal server is not running. Start it in Settings → Customer Portal.");
      }
    } catch (err) {
      addToast("error", "Failed to generate portal link: " + String(err));
    }
  }

  async function printJobSheet() {
    // Load business info for the job sheet header
    const info = await settingsRepo.getMultiple(["business_name", "business_phone", "business_email", "business_address"]);
    setBusinessInfo(info);

    // Generate QR code. Prefer a customer-facing portal URL (cloud → LAN) so
    // the customer can scan the sheet and land on their order status page. If
    // no portal is reachable, fall back to encoding the order number itself
    // so an internal USB barcode scanner can still look up the job.
    if (order) {
      try {
        const link = await buildOrderPortalUrl(order.id);
        const payload = link.url ?? order.order_number;
        const dataUrl = await QRCode.toDataURL(payload, {
          // Larger size so a full URL remains scannable on printed sheets.
          // A bare order number renders fine at this size too.
          width: 160,
          margin: 1,
          color: { dark: "#000000", light: "#ffffff" },
        });
        setQrDataUrl(dataUrl);
        setQrLinkKind(link.kind);
      } catch {
        setQrDataUrl("");
        setQrLinkKind("none");
      }
    }

    setShowJobSheet(true);
    setTimeout(() => window.print(), 100);
  }

  if (!order) {
    return <div className="p-6"><p className="text-text-muted">Loading...</p></div>;
  }

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <button onClick={() => navigate("/orders")} className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4 cursor-pointer">
        <ArrowLeft size={16} /> All Orders
      </button>

      <div className="flex items-start justify-between mb-6">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold">Order {order.order_number}</h1>
            {order.rush === 1 && (
              <span className="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-medium">RUSH</span>
            )}
          </div>
          <Link to={`/customers/${order.customer_id}`} className="text-text-muted hover:text-primary">
            {order.customer_name}
          </Link>
        </div>
        <div className="flex items-center gap-2 print:hidden">
          <button onClick={printJobSheet}
            className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg hover:bg-surface-alt text-sm cursor-pointer">
            <Printer size={14} /> Job Sheet
          </button>
          <button onClick={() => navigate(`/invoices/new?order=${id}`)}
            className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg hover:bg-surface-alt text-sm cursor-pointer">
            <DollarSign size={14} /> Create Invoice
          </button>
          {(order.status === "completed" || order.status === "delivered") && (
            <button onClick={() => navigate(`/orders/new?reorder=${id}`)}
              className="flex items-center gap-2 border border-success/30 text-success px-3 py-1.5 rounded-lg hover:bg-success-light text-sm cursor-pointer">
              <RotateCcw size={14} /> Reorder
            </button>
          )}
          <button onClick={() => openAiChat("order", Number(id))}
            className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg text-sm cursor-pointer hover:bg-surface-alt">
            <Bot size={14} /> AI
          </button>
          <button onClick={generatePortalLink}
            className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg text-sm cursor-pointer hover:bg-surface-alt">
            <Globe size={14} /> {portalCopied ? "Copied!" : "Portal Link"}
          </button>
          <button onClick={() => navigate(`/orders/${id}/edit`)}
            className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg hover:bg-surface-alt text-sm cursor-pointer">
            <Edit size={14} /> Edit
          </button>
          <RoleGate action="delete_orders">
            <button onClick={handleDelete}
              className="flex items-center gap-2 border border-danger/30 text-danger px-3 py-1.5 rounded-lg hover:bg-danger-light text-sm cursor-pointer">
              <Trash2 size={14} /> Delete
            </button>
          </RoleGate>
        </div>
      </div>

      {/* Quote approval banner */}
      {order.status === "quote" && (
        <div className="bg-info-light border border-primary/20 rounded-lg p-4 mb-6 flex items-center justify-between">
          <div>
            <p className="font-medium text-blue-800">This is a quote/estimate</p>
            <p className="text-sm text-blue-600">Approve it to convert to an active order</p>
          </div>
          <button onClick={() => statusConfirm.requestChange("approved")}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 text-sm font-medium cursor-pointer">
            Approve Quote
          </button>
        </div>
      )}

      {/* Status bar */}
      <div className="bg-surface rounded-lg border border-border p-4 mb-6">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-sm font-medium">Status:</span>
          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[order.status] || ""}`}>
            {order.status.replace("_", " ")}
          </span>
        </div>
        {statusConfirm.pending ? (
          <StatusConfirm
            newStatus={statusConfirm.pending}
            badgeClass={statusColors[statusConfirm.pending]}
            onConfirm={statusConfirm.confirm}
            onCancel={statusConfirm.cancel}
          />
        ) : (
          <div className="flex gap-2 flex-wrap">
            {["quote", "approved", "in_production", "completed", "delivered"].map((s) => (
              <button key={s} onClick={() => statusConfirm.requestChange(s)}
                disabled={order.status === s}
                className={`text-xs px-3 py-1 rounded-lg border transition-colors cursor-pointer ${
                  order.status === s ? "bg-primary text-white border-primary" : "border-border hover:bg-surface-alt"
                }`}>
                {s.replace("_", " ")}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between mt-2">
          <StatusHistory entityType="order" entityId={Number(id)} statusColors={statusColors} refreshKey={historyKey} />
          {order.customer_email && (
            <button
              onClick={async () => {
                const result = await sendOrderStatusEmail({
                  customerEmail: order.customer_email!,
                  customerName: order.customer_name,
                  orderNumber: order.order_number,
                  newStatus: order.status,
                  orderId: Number(id),
                });
                if (result.method === "smtp") {
                  addToast(result.sent ? "success" : "error", result.sent ? "Email sent" : `Email failed: ${result.error}`);
                }
              }}
              className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer"
            >
              <Mail size={12} /> Notify Customer
            </button>
          )}
        </div>
      </div>

      {/* Details grid */}
      <div className="grid grid-cols-2 gap-6 mb-6">
        <div className="bg-surface rounded-lg border border-border p-4 space-y-3">
          <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">Order Info</h3>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div><span className="text-text-muted">Order Date:</span><br />{order.order_date}</div>
            <div><span className="text-text-muted">Due Date:</span><br />{order.due_date || "—"}</div>
            <div><span className="text-text-muted">Quantity:</span><br />{order.quantity}</div>
            <div><span className="text-text-muted">Price/Unit:</span><br />{order.price_per_unit ? `$${order.price_per_unit.toFixed(2)}` : "—"}</div>
            {order.machine_assignment && (
              <div><span className="text-text-muted">Machine:</span><br />
                <span className="bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded text-xs font-medium">{order.machine_assignment}</span>
              </div>
            )}
          </div>
          {order.total_price != null && (
            <div className="pt-2 border-t border-border">
              <span className="text-lg font-bold">${order.total_price.toFixed(2)}</span>
              <span className="text-sm text-text-muted ml-1">total</span>
            </div>
          )}
        </div>

        <div className="bg-surface rounded-lg border border-border p-4 space-y-3">
          <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">Garment</h3>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div><span className="text-text-muted">Type:</span><br />{order.garment_type || "—"}</div>
            <div><span className="text-text-muted">Color:</span><br />{order.garment_color || "—"}</div>
            <div><span className="text-text-muted">Brand/Style:</span><br />{order.garment_brand_style || "—"}</div>
            <div><span className="text-text-muted">Source:</span><br />{order.garment_source?.replace("_", " ") || "—"}</div>
            {order.garment_source === "ordered" && order.garment_supplier && (
              <div><span className="text-text-muted">Supplier:</span><br />{order.garment_supplier}</div>
            )}
            {order.garment_cost != null && (
              <div><span className="text-text-muted">Garment Cost:</span><br />${order.garment_cost.toFixed(2)}</div>
            )}
          </div>
        </div>
      </div>

      {/* Thread Consumption Summary */}
      {(consumptionData || actualConsumption) && (
        <div className="bg-surface rounded-lg border border-border p-4 mb-6">
          <h3 className="text-sm font-semibold flex items-center gap-2 mb-2">
            <Ribbon size={14} className="text-accent" />
            {actualConsumption ? "Thread Used" : "Estimated Thread Consumption"}
          </h3>
          {actualConsumption ? (
            <div className="flex items-center gap-6 text-sm">
              <span>{actualConsumption.count} colors deducted</span>
              <span className="text-text-muted">~{actualConsumption.totalMeters.toFixed(0)}m total thread</span>
            </div>
          ) : consumptionData && (
            <div>
              <div className="flex items-center gap-6 text-sm mb-2">
                <span>~{consumptionData.totalMeters.toFixed(0)}m total thread</span>
                <span>{consumptionData.deducted.length} colors</span>
                {consumptionData.estimatedCost > 0 && (
                  <span className="text-text-muted">~${consumptionData.estimatedCost.toFixed(2)} thread cost</span>
                )}
              </div>
              {consumptionData.warnings.length > 0 && (
                <div className="space-y-0.5">
                  {consumptionData.warnings.map((w, i) => (
                    <div key={i} className="text-xs text-warning flex items-center gap-1">
                      <AlertTriangle size={11} /> {w}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Line items / designs */}
      <div className="bg-surface rounded-lg border border-border mb-6">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="font-semibold flex items-center gap-2">
            <Palette size={16} /> Line Items ({lineItems.length})
          </h2>
          <div className="flex items-center gap-3">
            <button onClick={() => startAddLineItem(false)}
              className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer">
              <Plus size={12} /> Add Design
            </button>
            <button onClick={() => startAddLineItem(true)}
              className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer">
              <Plus size={12} /> Add Custom Item
            </button>
          </div>
        </div>

        {/* Add/Edit line item form */}
        {showLineItemForm && (
          <div className="px-4 py-3 border-b border-border bg-accent-light">
            {lineItemForm.is_custom ? (
              <div className="mb-2">
                <label className="block text-xs font-medium mb-1">Item Description *</label>
                <input type="text" value={lineItemForm.description}
                  onChange={(e) => setLineItemForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="e.g., Screen Printing, Rush Fee, Custom Patch..."
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary"
                  autoFocus />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 mb-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">Design *</label>
                    <select value={lineItemForm.design_id}
                      onChange={(e) => onDesignSelected(e.target.value)}
                      className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                      <option value="">Select design...</option>
                      {designs.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}{d.customer_name ? ` (${d.customer_name})` : ""}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Version</label>
                    <select value={lineItemForm.design_version_id}
                      onChange={(e) => onVersionSelected(e.target.value)}
                      className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                      <option value="">Select version...</option>
                      {versions.map((v) => <option key={v.id} value={v.id}>v{v.version_number}{v.label ? ` — ${v.label}` : ""}</option>)}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 mb-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">Stitch File</label>
                    <select value={lineItemForm.design_file_id}
                      onChange={(e) => setLineItemForm((f) => ({ ...f, design_file_id: e.target.value }))}
                      className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                      <option value="">Select file...</option>
                      {fileOptions.map((f) => <option key={f.id} value={f.id}>{f.file_name}{f.variant_label ? ` (${f.variant_label})` : ""}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Thread Profile</label>
                    <select value={lineItemForm.thread_profile_id}
                      onChange={(e) => setLineItemForm((f) => ({ ...f, thread_profile_id: e.target.value }))}
                      className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                      <option value="">Select profile...</option>
                      {profileOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </div>
                </div>
              </>
            )}
            <div className={`grid ${lineItemForm.is_custom ? "grid-cols-2" : "grid-cols-3"} gap-3 mb-2`}>
              {!lineItemForm.is_custom && (
                <div>
                  <label className="block text-xs font-medium mb-1">Placement</label>
                  <select value={lineItemForm.placement}
                    onChange={(e) => setLineItemForm((f) => ({ ...f, placement: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                    <option value="">Select placement...</option>
                    {placements.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium mb-1">Quantity</label>
                <input type="number" min="1" value={lineItemForm.quantity}
                  onChange={(e) => setLineItemForm((f) => ({ ...f, quantity: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Unit Price ($)</label>
                <input type="number" step="0.01" value={lineItemForm.unit_price} placeholder="0.00"
                  onChange={(e) => setLineItemForm((f) => ({ ...f, unit_price: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
            </div>
            <div className="mb-2">
              <label className="block text-xs font-medium mb-1">Notes</label>
              <input type="text" value={lineItemForm.notes} placeholder="Notes for this line item..."
                onChange={(e) => setLineItemForm((f) => ({ ...f, notes: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
            </div>
            {!lineItemForm.is_custom && (
            <>
            <div className="mb-2">
              <label className="block text-xs font-medium mb-1">Decoration Type</label>
              <select value={lineItemForm.decoration_type}
                onChange={(e) => setLineItemForm((f) => ({ ...f, decoration_type: e.target.value, applique_type: "", applique_material: "" }))}
                className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                <option value="embroidery">Embroidery</option>
                <option value="applique">Appliqué</option>
                <option value="both">Both (Embroidery + Appliqué)</option>
              </select>
            </div>
            {(lineItemForm.decoration_type === "applique" || lineItemForm.decoration_type === "both") && (
              <div className="grid grid-cols-2 gap-3 mb-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Appliqué Type</label>
                  <select value={lineItemForm.applique_type}
                    onChange={(e) => setLineItemForm((f) => ({ ...f, applique_type: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                    <option value="">Select type...</option>
                    <option value="clean_cut">Clean Cut with Zig Stitch</option>
                    <option value="distressed">Distressed / Frayed Edge</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Appliqué Material</label>
                  <input type="text" value={lineItemForm.applique_material} placeholder="e.g., felt, twill..."
                    onChange={(e) => setLineItemForm((f) => ({ ...f, applique_material: e.target.value }))}
                    className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
                </div>
              </div>
            )}
            </>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => { setShowLineItemForm(false); setEditingLineItemId(null); }}
                className="flex items-center gap-1 text-xs px-3 py-1 border border-border rounded hover:bg-surface-alt cursor-pointer">
                <X size={11} /> Cancel
              </button>
              <button onClick={saveLineItem}
                disabled={lineItemForm.is_custom ? !lineItemForm.description.trim() : !lineItemForm.design_id}
                className="flex items-center gap-1 text-xs bg-primary text-white px-3 py-1 rounded hover:bg-primary-hover disabled:opacity-50 cursor-pointer">
                <Save size={11} /> {editingLineItemId ? "Update" : "Add"}
              </button>
            </div>
          </div>
        )}

        {lineItems.length === 0 && !showLineItemForm ? (
          <p className="px-4 py-6 text-center text-sm text-text-muted">
            No items linked to this order yet — click "Add Design" or "Add Custom Item" above
          </p>
        ) : (
          <div className="divide-y divide-border">
            {lineItems.map((li) => (
              <div key={li.id} className="px-4 py-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {li.description && !li.design_id ? (
                      <>
                        <Package size={16} className="text-text-muted" />
                        <span className="text-sm font-medium">{li.description}</span>
                      </>
                    ) : (
                      <>
                        <Thumbnail src={li.design_id ? designThumbnails[li.design_id] || null : null} size={32} />
                        {li.design_id ? (
                          <Link to={`/designs/${li.design_id}`} className="text-sm font-medium text-primary hover:text-primary-hover">
                            {li.design_name}
                          </Link>
                        ) : (
                          <span className="text-sm text-text-muted">Unknown design</span>
                        )}
                      </>
                    )}
                    {li.placement && (
                      <span className="text-xs bg-surface-alt px-1.5 py-0.5 rounded border border-border">{li.placement}</span>
                    )}
                    {li.decoration_type && li.decoration_type !== "embroidery" && (
                      <span className="text-xs bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded border border-amber-200 font-medium">
                        {li.decoration_type === "applique" ? "APPLIQUÉ" : "EMBD + APPLIQUÉ"}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-sm text-text-muted">
                    <span>x{li.quantity}</span>
                    {li.unit_price != null && <span>${li.unit_price.toFixed(2)}</span>}
                    <button onClick={() => startEditLineItem(li)} className="text-text-muted hover:text-primary cursor-pointer">
                      <Edit size={12} />
                    </button>
                    <button onClick={() => removeLineItem(li.id)} className="text-text-muted hover:text-danger cursor-pointer">
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                {(li.version_label || li.file_name || li.profile_name || li.applique_type || li.applique_material) && (
                  <div className="flex gap-3 mt-1 text-xs text-text-muted flex-wrap">
                    {li.version_label && <span>version: {li.version_label}</span>}
                    {li.file_name && <span>file: {li.file_name}</span>}
                    {li.profile_name && <span>colors: {li.profile_name}</span>}
                    {li.applique_type && <span>type: {li.applique_type === "clean_cut" ? "clean cut" : "distressed"}</span>}
                    {li.applique_material && <span>material: {li.applique_material}</span>}
                  </div>
                )}
                {li.notes && <p className="text-xs text-text-muted mt-1 italic">{li.notes}</p>}
                {li.thread_profile_id && threadData[li.thread_profile_id] && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {threadData[li.thread_profile_id].map((tc) => (
                      <span key={tc.needle_position} className="inline-flex items-center gap-1 text-xs border border-border rounded px-1.5 py-0.5">
                        {tc.hex_color && (
                          <span className="w-2.5 h-2.5 rounded-full border border-border inline-block" style={{ backgroundColor: tc.hex_color }} />
                        )}
                        <span className="text-text-muted">#{tc.needle_position}</span>
                        <span>{tc.color_name}</span>
                        {tc.quantity_on_hand != null ? (
                          tc.quantity_on_hand === 0 ? (
                            <span title="Out of stock"><XCircle size={10} className="text-red-500" /></span>
                          ) : tc.quantity_on_hand <= (tc.minimum_stock || 0) ? (
                            <span title={`Low stock: ${tc.quantity_on_hand}`}><AlertTriangle size={10} className="text-yellow-500" /></span>
                          ) : (
                            <span title={`In stock: ${tc.quantity_on_hand}`}><CheckCircle size={10} className="text-green-500" /></span>
                          )
                        ) : (
                          <span title="Not in inventory"><XCircle size={10} className="text-gray-300" /></span>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Job Expenses */}
      <div className="bg-surface rounded-lg border border-border mb-6 print:hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="font-semibold flex items-center gap-2">
            <Receipt size={16} /> Job Expenses ({expenses.length})
          </h2>
          <button onClick={startAddExpense}
            className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer">
            <Plus size={12} /> Add Expense
          </button>
        </div>

        {showExpenseForm && (
          <div className="px-4 py-3 border-b border-border bg-accent-light">
            <div className="grid grid-cols-2 gap-3 mb-2">
              <div>
                <label className="block text-xs font-medium mb-1">Description *</label>
                <input type="text" value={expenseForm.description}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="e.g., Custom appliqué fabric, Outsourced digitizing..."
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary"
                  autoFocus />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Category</label>
                <select value={expenseForm.category}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, category: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm bg-surface outline-none focus:border-primary cursor-pointer">
                  <option value="applique_material">Appliqué Material</option>
                  <option value="blank_garment">Blank Garment</option>
                  <option value="outsource">Outsource / Subcontract</option>
                  <option value="shipping">Shipping</option>
                  <option value="supplies">Supplies</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3 mb-2">
              <div>
                <label className="block text-xs font-medium mb-1">Quantity</label>
                <input type="number" min="0" step="0.01" value={expenseForm.quantity}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, quantity: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Unit Cost ($)</label>
                <input type="number" step="0.01" value={expenseForm.unit_cost} placeholder="0.00"
                  onChange={(e) => setExpenseForm((f) => ({ ...f, unit_cost: e.target.value }))}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Total</label>
                <div className="border border-border rounded px-2 py-1.5 text-sm bg-surface-alt text-text-muted">
                  {expenseForm.unit_cost && expenseForm.quantity
                    ? `$${(parseFloat(expenseForm.unit_cost) * parseFloat(expenseForm.quantity)).toFixed(2)}`
                    : "—"}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 mb-2">
              <div>
                <label className="block text-xs font-medium mb-1">Supplier</label>
                <input type="text" value={expenseForm.supplier}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, supplier: e.target.value }))}
                  placeholder="Supplier name (optional)"
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Notes</label>
                <input type="text" value={expenseForm.notes}
                  onChange={(e) => setExpenseForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Optional notes..."
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => { setShowExpenseForm(false); setEditingExpenseId(null); }}
                className="flex items-center gap-1 text-xs px-3 py-1 border border-border rounded hover:bg-surface-alt cursor-pointer">
                <X size={11} /> Cancel
              </button>
              <button onClick={saveExpense} disabled={!expenseForm.description.trim()}
                className="flex items-center gap-1 text-xs bg-primary text-white px-3 py-1 rounded hover:bg-primary-hover disabled:opacity-50 cursor-pointer">
                <Save size={11} /> {editingExpenseId ? "Update" : "Add"}
              </button>
            </div>
          </div>
        )}

        {expenses.length === 0 && !showExpenseForm ? (
          <p className="px-4 py-6 text-center text-sm text-text-muted">
            No job expenses recorded — click "Add Expense" to track costs for this order
          </p>
        ) : (
          <div className="divide-y divide-border">
            {expenses.map((exp) => (
              <div key={exp.id} className="px-4 py-2.5 flex items-center justify-between">
                <div>
                  <span className="text-sm font-medium">{exp.description}</span>
                  <span className="text-xs bg-surface-alt px-1.5 py-0.5 rounded border border-border ml-2">
                    {exp.category.replace("_", " ")}
                  </span>
                  {exp.supplier && <span className="text-xs text-text-muted ml-2">from {exp.supplier}</span>}
                  {exp.notes && <span className="text-xs text-text-muted ml-2 italic">— {exp.notes}</span>}
                </div>
                <div className="flex items-center gap-3 text-sm text-text-muted">
                  <span>{exp.quantity} × ${exp.unit_cost.toFixed(2)}</span>
                  <span className="font-medium text-text">${exp.total_cost.toFixed(2)}</span>
                  <button onClick={() => startEditExpense(exp)} className="text-text-muted hover:text-primary cursor-pointer">
                    <Edit size={12} />
                  </button>
                  <button onClick={() => removeExpense(exp.id)} className="text-text-muted hover:text-danger cursor-pointer">
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
            {expenses.length > 0 && (
              <div className="px-4 py-2.5 bg-surface-alt flex justify-between text-sm">
                <span className="font-medium text-text-muted">Total Expenses</span>
                <span className="font-bold">${expenses.reduce((s, e) => s + e.total_cost, 0).toFixed(2)}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Profit Summary */}
      {order.total_price != null && expenses.length > 0 && (
        <div className="bg-surface rounded-lg border border-border p-4 mb-6 print:hidden">
          <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide mb-2">Job Profit Summary</h3>
          <div className="grid grid-cols-3 gap-4 text-sm">
            <div>
              <span className="text-text-muted">Revenue</span>
              <div className="text-lg font-bold">${order.total_price.toFixed(2)}</div>
            </div>
            <div>
              <span className="text-text-muted">Expenses</span>
              <div className="text-lg font-bold text-danger">
                -${(expenses.reduce((s, e) => s + e.total_cost, 0) + (order.garment_cost ? order.garment_cost * order.quantity : 0)).toFixed(2)}
              </div>
              <div className="text-xs text-text-muted">
                {order.garment_cost ? `Garments: $${(order.garment_cost * order.quantity).toFixed(2)} · ` : ""}
                Job expenses: ${expenses.reduce((s, e) => s + e.total_cost, 0).toFixed(2)}
              </div>
            </div>
            <div>
              <span className="text-text-muted">Margin</span>
              {(() => {
                const totalExpenses = expenses.reduce((s, e) => s + e.total_cost, 0) + (order.garment_cost ? order.garment_cost * order.quantity : 0);
                const margin = order.total_price! - totalExpenses;
                const pct = order.total_price! > 0 ? (margin / order.total_price!) * 100 : 0;
                return (
                  <>
                    <div className={`text-lg font-bold ${margin >= 0 ? "text-success" : "text-danger"}`}>
                      ${margin.toFixed(2)}
                    </div>
                    <div className="text-xs text-text-muted">{pct.toFixed(1)}% margin</div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Notes */}
      {order.notes && (
        <div className="bg-surface rounded-lg border border-border p-4 print:hidden">
          <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide mb-2">Notes</h3>
          <p className="text-sm whitespace-pre-line">{order.notes}</p>
        </div>
      )}

      {/* Printable Job Sheet */}
      {showJobSheet && (
        <div className="hidden print:block fixed inset-0 bg-white z-50 text-black" style={{ fontFamily: "Arial, sans-serif", fontSize: "11px" }}>
          <div style={{ padding: "16px 20px", maxWidth: "100%" }}>

            {/* Rush banner */}
            {order.rush === 1 && (
              <div style={{ background: "#dc2626", color: "white", textAlign: "center", padding: "6px", fontWeight: "bold", fontSize: "14px", letterSpacing: "2px", marginBottom: "10px", borderRadius: "4px" }}>
                *** RUSH ORDER ***
              </div>
            )}

            {/* Header row: business info | order number + QR */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", borderBottom: "2px solid black", paddingBottom: "10px", marginBottom: "10px" }}>
              <div>
                <div style={{ fontSize: "16px", fontWeight: "bold" }}>{businessInfo.business_name || "Job Sheet"}</div>
                {businessInfo.business_address && (
                  <div style={{ color: "#555", marginTop: "2px" }}>{businessInfo.business_address.replace(/\n/g, " · ")}</div>
                )}
                <div style={{ marginTop: "2px" }}>
                  {businessInfo.business_phone && <span>{businessInfo.business_phone}</span>}
                  {businessInfo.business_phone && businessInfo.business_email && <span style={{ margin: "0 6px" }}>·</span>}
                  {businessInfo.business_email && <span>{businessInfo.business_email}</span>}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "flex-start", gap: "12px" }}>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: "20px", fontWeight: "bold" }}>Order {order.order_number}</div>
                  <div style={{ marginTop: "4px" }}>
                    <span style={{ background: "#f3f4f6", border: "1px solid #d1d5db", borderRadius: "4px", padding: "2px 8px" }}>
                      {order.status.replace("_", " ").toUpperCase()}
                    </span>
                  </div>
                  <div style={{ marginTop: "4px", color: "#6b7280", fontSize: "10px" }}>
                    Ordered: {order.order_date}
                  </div>
                </div>
                {qrDataUrl && (
                  <div style={{ textAlign: "center" }}>
                    <img src={qrDataUrl} alt={`QR: ${order.order_number}`} style={{ width: "110px", height: "110px" }} />
                    <div style={{ fontSize: "9px", color: "#6b7280" }}>
                      {qrLinkKind === "cloud" || qrLinkKind === "lan" ? "scan for order status" : "scan to look up"}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Key info row: due date + quantity + machine */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: "8px", marginBottom: "10px" }}>
              <div style={{ border: `2px solid ${order.due_date ? "#dc2626" : "#d1d5db"}`, borderRadius: "6px", padding: "6px 10px" }}>
                <div style={{ fontSize: "9px", color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.5px" }}>Due Date</div>
                <div style={{ fontSize: "14px", fontWeight: "bold", color: order.due_date ? "#dc2626" : "#374151" }}>
                  {order.due_date || "Open"}
                </div>
              </div>
              <div style={{ border: "1px solid #d1d5db", borderRadius: "6px", padding: "6px 10px" }}>
                <div style={{ fontSize: "9px", color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.5px" }}>Quantity</div>
                <div style={{ fontSize: "14px", fontWeight: "bold" }}>{order.quantity}</div>
              </div>
              <div style={{ border: "1px solid #d1d5db", borderRadius: "6px", padding: "6px 10px" }}>
                <div style={{ fontSize: "9px", color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.5px" }}>Machine</div>
                <div style={{ fontSize: "13px", fontWeight: "bold" }}>{order.machine_assignment || "Unassigned"}</div>
              </div>
              <div style={{ border: "1px solid #d1d5db", borderRadius: "6px", padding: "6px 10px" }}>
                <div style={{ fontSize: "9px", color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.5px" }}>Designs</div>
                <div style={{ fontSize: "14px", fontWeight: "bold" }}>{lineItems.length}</div>
              </div>
            </div>

            {/* Customer + Garment row */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginBottom: "10px" }}>
              {/* Customer */}
              <div style={{ border: "1px solid #d1d5db", borderRadius: "6px", padding: "8px 10px" }}>
                <div style={{ fontSize: "9px", color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: "4px" }}>Customer</div>
                <div style={{ fontWeight: "bold", fontSize: "13px" }}>{order.customer_name}</div>
                {order.customer_phone && (
                  <div style={{ color: "#374151", marginTop: "2px" }}>{order.customer_phone}</div>
                )}
                {order.customer_email && (
                  <div style={{ color: "#374151", marginTop: "1px" }}>{order.customer_email}</div>
                )}
              </div>
              {/* Garment */}
              <div style={{ border: "1px solid #d1d5db", borderRadius: "6px", padding: "8px 10px" }}>
                <div style={{ fontSize: "9px", color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: "4px" }}>Garment</div>
                {order.garment_brand_style && <div style={{ fontWeight: "bold" }}>{order.garment_brand_style}</div>}
                <div style={{ marginTop: "2px" }}>
                  {[order.garment_type, order.garment_color].filter(Boolean).join(" · ") || "—"}
                </div>
                {order.garment_source && (
                  <div style={{ color: "#6b7280", marginTop: "2px" }}>
                    Source: {order.garment_source.replace("_", " ")}
                    {order.garment_supplier && ` — ${order.garment_supplier}`}
                  </div>
                )}
              </div>
            </div>

            {/* Designs */}
            {lineItems.map((li, idx) => {
              const threads = li.thread_profile_id ? threadData[li.thread_profile_id] : null;
              const thumb = li.design_id ? designThumbnails[li.design_id] : null;
              return (
                <div key={li.id} style={{ border: "1px solid #9ca3af", borderRadius: "6px", padding: "8px 10px", marginBottom: "8px" }}>
                  {/* Design header */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "6px" }}>
                    <div style={{ display: "flex", alignItems: "flex-start", gap: "8px" }}>
                      {thumb && (
                        <img src={thumb} alt="" style={{ width: "48px", height: "48px", objectFit: "contain", border: "1px solid #e5e7eb", borderRadius: "4px", background: "#f9fafb" }} />
                      )}
                      <div>
                        <div style={{ fontWeight: "bold", fontSize: "13px" }}>
                          {idx + 1}. {li.design_name || "Design"}
                        </div>
                        <div style={{ color: "#6b7280", marginTop: "2px" }}>
                          {li.placement && <span style={{ background: "#e5e7eb", borderRadius: "3px", padding: "1px 6px", marginRight: "8px" }}>{li.placement}</span>}
                          {li.version_label && <span>v{li.version_label}</span>}
                          {li.profile_name && <span style={{ marginLeft: "8px" }}>Profile: {li.profile_name}</span>}
                        </div>
                        {li.file_name && <div style={{ color: "#9ca3af", marginTop: "1px", fontSize: "10px" }}>File: {li.file_name}</div>}
                        {li.notes && <div style={{ color: "#6b7280", fontStyle: "italic", marginTop: "2px" }}>{li.notes}</div>}
                      </div>
                    </div>
                    <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <div style={{ fontWeight: "bold" }}>×{li.quantity}</div>
                      {li.unit_price != null && <div style={{ color: "#6b7280" }}>${li.unit_price.toFixed(2)}/ea</div>}
                    </div>
                  </div>

                  {/* Appliqué info */}
                  {(li.decoration_type === "applique" || li.decoration_type === "both") && (
                    <div style={{ background: "#f9fafb", border: "1px solid #d1d5db", borderRadius: "4px", padding: "4px 8px", marginBottom: "6px", fontSize: "10px" }}>
                      <strong>Appliqué:</strong>{" "}
                      {li.applique_type === "clean_cut" ? "Clean Cut w/ Zig Stitch" : li.applique_type === "distressed" ? "Distressed / Frayed Edge" : li.applique_type || ""}
                      {li.applique_material && <span style={{ marginLeft: "12px" }}><strong>Material:</strong> {li.applique_material}</span>}
                    </div>
                  )}

                  {/* Thread color chart */}
                  {threads && threads.length > 0 && (
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "10px" }}>
                      <thead>
                        <tr style={{ background: "#f3f4f6" }}>
                          <th style={{ border: "1px solid #d1d5db", padding: "3px 6px", textAlign: "left", width: "32px" }}>Ndl</th>
                          <th style={{ border: "1px solid #d1d5db", padding: "3px 6px", textAlign: "left", width: "20px" }}></th>
                          <th style={{ border: "1px solid #d1d5db", padding: "3px 6px", textAlign: "left" }}>Color Name</th>
                          <th style={{ border: "1px solid #d1d5db", padding: "3px 6px", textAlign: "left" }}>Brand</th>
                          <th style={{ border: "1px solid #d1d5db", padding: "3px 6px", textAlign: "left" }}>Code</th>
                          <th style={{ border: "1px solid #d1d5db", padding: "3px 6px", textAlign: "left", width: "60px" }}>Stock</th>
                        </tr>
                      </thead>
                      <tbody>
                        {threads.map((tc) => (
                          <tr key={tc.needle_position}>
                            <td style={{ border: "1px solid #d1d5db", padding: "3px 6px", fontWeight: "bold", textAlign: "center" }}>{tc.needle_position}</td>
                            <td style={{ border: "1px solid #d1d5db", padding: "3px 6px" }}>
                              {tc.hex_color && (
                                <span style={{ display: "inline-block", width: "14px", height: "14px", background: tc.hex_color, border: "1px solid #9ca3af", borderRadius: "2px", verticalAlign: "middle" }} />
                              )}
                            </td>
                            <td style={{ border: "1px solid #d1d5db", padding: "3px 6px" }}>{tc.color_name}</td>
                            <td style={{ border: "1px solid #d1d5db", padding: "3px 6px", color: "#6b7280" }}>{tc.thread_brand || "—"}</td>
                            <td style={{ border: "1px solid #d1d5db", padding: "3px 6px", color: "#6b7280" }}>{tc.color_code || "—"}</td>
                            <td style={{ border: "1px solid #d1d5db", padding: "3px 6px" }}>
                              {tc.quantity_on_hand == null ? (
                                <span style={{ color: "#9ca3af" }}>—</span>
                              ) : tc.quantity_on_hand === 0 ? (
                                <span style={{ color: "#dc2626", fontWeight: "bold" }}>OUT</span>
                              ) : tc.quantity_on_hand <= (tc.minimum_stock || 0) ? (
                                <span style={{ color: "#d97706" }}>Low ({tc.quantity_on_hand})</span>
                              ) : (
                                <span style={{ color: "#16a34a" }}>{tc.quantity_on_hand}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {!threads || threads.length === 0 && (
                    <div style={{ color: "#9ca3af", fontStyle: "italic", fontSize: "10px" }}>No thread profile assigned</div>
                  )}
                </div>
              );
            })}

            {/* Order notes */}
            {order.notes && (
              <div style={{ border: "1px solid #d1d5db", borderRadius: "6px", padding: "8px 10px", marginBottom: "8px", background: "#fefce8" }}>
                <div style={{ fontSize: "9px", color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: "4px" }}>Order Notes</div>
                <div style={{ whiteSpace: "pre-line" }}>{order.notes}</div>
              </div>
            )}

            {/* Footer */}
            <div style={{ borderTop: "1px solid #e5e7eb", paddingTop: "6px", color: "#9ca3af", fontSize: "9px", display: "flex", justifyContent: "space-between" }}>
              <span>Printed: {new Date().toLocaleString()}</span>
              <span>{businessInfo.business_name} · {order.order_number}</span>
            </div>
          </div>

          <button onClick={() => setShowJobSheet(false)}
            className="print:hidden fixed top-4 right-4 bg-gray-200 px-3 py-1 rounded text-sm cursor-pointer">
            Close Preview
          </button>
        </div>
      )}

      {/* AI Chat is now in the persistent drawer — see AIChatDrawer */}
    </div>
  );
}
