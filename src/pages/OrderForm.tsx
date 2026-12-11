import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Save, Calculator } from "lucide-react";
import { orderRepo, customerRepo, settingsRepo } from "../lib/repositories";
import { getPricingTemplates, calculatePrice, type PricingTemplate } from "../lib/pricing";
import { useToast } from "../components/Toast";

interface CustomerOption {
  id: number;
  name: string;
  company: string | null;
}

interface OrderData {
  order_number: string;
  customer_id: number | null;
  status: string;
  order_date: string;
  due_date: string;
  garment_type: string;
  garment_color: string;
  garment_brand_style: string;
  garment_source: string;
  garment_supplier: string;
  garment_cost: string;
  quantity: string;
  price_per_unit: string;
  rush: boolean;
  notes: string;
  machine_assignment: string;
}

interface ReorderLineItem {
  design_id: number | null;
  design_version_id: number | null;
  design_file_id: number | null;
  thread_profile_id: number | null;
  placement: string | null;
  quantity: number;
  unit_price: number | null;
  notes: string | null;
}

const statuses = ["quote", "approved", "in_production", "completed", "delivered", "cancelled"];

export function OrderForm() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [machineNames, setMachineNames] = useState<string[]>([]);
  const [reorderLineItems, setReorderLineItems] = useState<ReorderLineItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [pricingTemplates, setPricingTemplates] = useState<PricingTemplate[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<PricingTemplate | null>(null);
  const [showPriceCalc, setShowPriceCalc] = useState(false);
  const [calcStitches, setCalcStitches] = useState("");
  const [calcColors, setCalcColors] = useState("");
  const [calcPlacement, setCalcPlacement] = useState("");

  const today = new Date().toISOString().split("T")[0];
  const [form, setForm] = useState<OrderData>({
    order_number: "",
    customer_id: null,
    status: "quote",
    order_date: today,
    due_date: "",
    garment_type: "",
    garment_color: "",
    garment_brand_style: "",
    garment_source: "ordered",
    garment_supplier: "",
    garment_cost: "",
    quantity: "1",
    price_per_unit: "",
    rush: false,
    notes: "",
    machine_assignment: "",
  });

  useEffect(() => {
    customerRepo.getOptions().then(setCustomers);
    getPricingTemplates().then((templates) => {
      setPricingTemplates(templates);
      const def = templates.find((t) => t.is_default);
      if (def) setSelectedTemplate(def);
    });
    settingsRepo.get("machine_names").then(
      (val) => { if (val) setMachineNames(val.split(",").map((m) => m.trim()).filter(Boolean)); }
    );

    if (isNew) {
      generateOrderNumber();
      const customerId = searchParams.get("customer");
      if (customerId) {
        setForm((f) => ({ ...f, customer_id: Number(customerId) }));
      }
      const reorderId = searchParams.get("reorder");
      if (reorderId) {
        loadReorder(Number(reorderId));
      }
    } else {
      loadOrder();
    }
  }, [id, isNew]);

  async function generateOrderNumber() {
    const year = new Date().getFullYear();
    const count = await orderRepo.countForYear(`${year}-%`);
    const num = (count || 0) + 1;
    setForm((f) => ({ ...f, order_number: `${year}-${String(num).padStart(4, "0")}` }));
  }

  async function loadOrder() {
    const row = await orderRepo.getById(Number(id));
    if (row) {
      setForm({
        order_number: row.order_number,
        customer_id: row.customer_id,
        status: row.status,
        order_date: row.order_date,
        due_date: row.due_date || "",
        garment_type: row.garment_type || "",
        garment_color: row.garment_color || "",
        garment_brand_style: row.garment_brand_style || "",
        garment_source: row.garment_source || "ordered",
        garment_supplier: row.garment_supplier || "",
        garment_cost: row.garment_cost?.toString() || "",
        quantity: row.quantity.toString(),
        price_per_unit: row.price_per_unit?.toString() || "",
        rush: !!row.rush,
        notes: row.notes || "",
        machine_assignment: row.machine_assignment || "",
      });
    }
  }

  async function loadReorder(sourceId: number) {
    const row = await orderRepo.getById(sourceId);
    if (row) {
      setForm((f) => ({
        ...f,
        customer_id: row.customer_id,
        status: "quote",
        order_date: today,
        due_date: "",
        garment_type: row.garment_type || "",
        garment_color: row.garment_color || "",
        garment_brand_style: row.garment_brand_style || "",
        garment_source: row.garment_source || "ordered",
        garment_supplier: row.garment_supplier || "",
        garment_cost: row.garment_cost?.toString() || "",
        quantity: row.quantity.toString(),
        price_per_unit: row.price_per_unit?.toString() || "",
        rush: !!row.rush,
        notes: row.notes || "",
        machine_assignment: "",
      }));
      // Load line items to copy after save
      const items = await orderRepo.getLineItems(sourceId);
      setReorderLineItems(items);
    }
  }

  function set(field: keyof OrderData) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      const value = e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value;
      setForm((f) => ({ ...f, [field]: value }));
    };
  }

  async function handleSave() {
    if (!form.customer_id) { addToast("warning", "Please select a customer."); return; }
    if (!form.order_number.trim()) { addToast("warning", "Order number is required."); return; }
    setSaving(true);

    const qty = parseInt(form.quantity) || 1;
    const ppu = parseFloat(form.price_per_unit) || null;
    const total = ppu ? ppu * qty : null;

    try {
      if (isNew) {
        const result = await orderRepo.create({
          order_number: form.order_number,
          customer_id: form.customer_id!,
          status: form.status,
          order_date: form.order_date,
          due_date: form.due_date || null,
          garment_type: form.garment_type || null,
          garment_color: form.garment_color || null,
          garment_brand_style: form.garment_brand_style || null,
          garment_source: form.garment_source || null,
          garment_supplier: form.garment_supplier || null,
          garment_cost: parseFloat(form.garment_cost) || null,
          quantity: qty,
          price_per_unit: ppu,
          total_price: total,
          rush: form.rush ? 1 : 0,
          notes: form.notes || null,
          machine_assignment: form.machine_assignment || null,
        });
        const newOrderId = result.lastInsertId;
        // Copy line items from reorder source
        for (const li of reorderLineItems) {
          await orderRepo.createLineItem({
            order_id: newOrderId,
            design_id: li.design_id,
            design_version_id: li.design_version_id,
            design_file_id: li.design_file_id,
            thread_profile_id: li.thread_profile_id,
            placement: li.placement,
            quantity: li.quantity,
            unit_price: li.unit_price,
            notes: li.notes,
            decoration_type: null,
            applique_type: null,
            applique_material: null,
          });
        }
        navigate(`/orders/${newOrderId}`, { replace: true });
      } else {
        await orderRepo.update(Number(id), {
          order_number: form.order_number,
          customer_id: form.customer_id!,
          status: form.status,
          order_date: form.order_date,
          due_date: form.due_date || null,
          garment_type: form.garment_type || null,
          garment_color: form.garment_color || null,
          garment_brand_style: form.garment_brand_style || null,
          garment_source: form.garment_source || null,
          garment_supplier: form.garment_supplier || null,
          garment_cost: parseFloat(form.garment_cost) || null,
          quantity: qty,
          price_per_unit: ppu,
          total_price: total,
          rush: form.rush ? 1 : 0,
          notes: form.notes || null,
          machine_assignment: form.machine_assignment || null,
        });
        navigate(`/orders/${id}`, { replace: true });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <button onClick={() => navigate(-1)} className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4 cursor-pointer">
        <ArrowLeft size={16} /> Back
      </button>

      <h1 className="text-2xl font-bold mb-6">{isNew ? "New Order" : "Edit Order"}</h1>

      <div className="bg-surface rounded-lg border border-border p-6 space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Order Number *</label>
            <input type="text" value={form.order_number} onChange={set("order_number")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Status</label>
            <select value={form.status} onChange={set("status")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
              {statuses.map((s) => (
                <option key={s} value={s}>{s.replace("_", " ")}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Customer *</label>
          <select
            value={form.customer_id ?? ""}
            onChange={(e) => setForm((f) => ({ ...f, customer_id: e.target.value ? Number(e.target.value) : null }))}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer"
          >
            <option value="">Select a customer...</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}{c.company ? ` (${c.company})` : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Order Date</label>
            <input type="date" value={form.order_date} onChange={set("order_date")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Due Date</label>
            <input type="date" value={form.due_date} onChange={set("due_date")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
        </div>

        <hr className="border-border" />
        <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">Garment Details</h3>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Type</label>
            <input type="text" value={form.garment_type} onChange={set("garment_type")} placeholder="polo, cap, jacket..."
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Color</label>
            <input type="text" value={form.garment_color} onChange={set("garment_color")} placeholder="Black, Navy..."
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Brand / Style</label>
            <input type="text" value={form.garment_brand_style} onChange={set("garment_brand_style")} placeholder="Gildan 18500"
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Source</label>
            <select value={form.garment_source} onChange={set("garment_source")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
              <option value="ordered">We order</option>
              <option value="customer_supplied">Customer supplies</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Garment Qty</label>
            <input type="number" min="1" value={form.quantity} onChange={set("quantity")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
        </div>
        {form.garment_source === "ordered" && (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">Supplier</label>
              <input type="text" value={form.garment_supplier} onChange={set("garment_supplier")} placeholder="Supplier name"
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Cost per Garment ($)</label>
              <input type="number" step="0.01" value={form.garment_cost} onChange={set("garment_cost")} placeholder="0.00"
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
            </div>
          </div>
        )}

        <hr className="border-border" />
        <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">Pricing</h3>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Quantity</label>
            <div className="border border-border rounded-lg px-3 py-2 text-sm bg-surface-alt">
              {form.quantity || "1"}
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Price per Unit ($)</label>
            <div className="flex gap-1">
              <input type="number" step="0.01" value={form.price_per_unit} onChange={set("price_per_unit")} placeholder="0.00"
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
              {pricingTemplates.length > 0 && (
                <button type="button" onClick={() => setShowPriceCalc(!showPriceCalc)}
                  title="Calculate from template"
                  className={`flex items-center gap-1 px-2 rounded-lg border text-sm cursor-pointer transition-colors ${
                    showPriceCalc ? "bg-primary text-white border-primary" : "border-border hover:bg-surface-alt"
                  }`}>
                  <Calculator size={14} />
                </button>
              )}
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Total</label>
            <div className="border border-border rounded-lg px-3 py-2 text-sm bg-surface-alt text-text-muted">
              {form.price_per_unit && form.quantity
                ? `$${(parseFloat(form.price_per_unit) * parseInt(form.quantity)).toFixed(2)}`
                : "—"}
            </div>
          </div>
        </div>

        {showPriceCalc && selectedTemplate && (
          <div className="bg-surface-alt rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-text-muted uppercase tracking-wide flex items-center gap-1">
                <Calculator size={12} /> Price Calculator
              </h4>
              {pricingTemplates.length > 1 && (
                <select
                  value={selectedTemplate.id}
                  onChange={(e) => {
                    const t = pricingTemplates.find((t) => t.id === Number(e.target.value));
                    if (t) setSelectedTemplate(t);
                  }}
                  className="text-xs border border-border rounded px-2 py-1 outline-none focus:border-primary bg-surface cursor-pointer"
                >
                  {pricingTemplates.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-text-muted mb-0.5">Stitch Count</label>
                <input type="number" value={calcStitches} onChange={(e) => setCalcStitches(e.target.value)}
                  placeholder="e.g., 8000"
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary bg-surface" />
              </div>
              <div>
                <label className="block text-xs text-text-muted mb-0.5">Number of Colors</label>
                <input type="number" value={calcColors} onChange={(e) => setCalcColors(e.target.value)}
                  placeholder="e.g., 5"
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary bg-surface" />
              </div>
              <div>
                <label className="block text-xs text-text-muted mb-0.5">Placement</label>
                <select value={calcPlacement} onChange={(e) => setCalcPlacement(e.target.value)}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
                  <option value="">None</option>
                  {["left chest", "right chest", "center chest", "full back", "upper back", "left sleeve", "right sleeve", "cap front", "cap back", "cap side"].map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
            </div>
            {(() => {
              const result = calculatePrice(
                selectedTemplate,
                parseInt(calcStitches) || 0,
                parseInt(calcColors) || 1,
                parseInt(form.quantity) || 1,
                calcPlacement || undefined
              );
              return (
                <div className="flex items-end justify-between">
                  <div className="space-y-0.5">
                    {result.breakdown.map((line, i) => (
                      <p key={i} className="text-xs text-text-muted">{line}</p>
                    ))}
                  </div>
                  <button type="button"
                    onClick={() => {
                      setForm((f) => ({ ...f, price_per_unit: result.pricePerUnit.toFixed(2) }));
                      setShowPriceCalc(false);
                    }}
                    className="bg-primary text-white px-3 py-1.5 rounded-lg text-sm hover:bg-primary-hover cursor-pointer whitespace-nowrap">
                    Use ${result.pricePerUnit.toFixed(2)}
                  </button>
                </div>
              );
            })()}
          </div>
        )}

        <div className="grid grid-cols-2 gap-4">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.rush} onChange={set("rush") as any}
              className="rounded border-border" />
            <span className="text-sm font-medium">Rush Order</span>
          </label>
          {machineNames.length > 0 && (
            <div>
              <label className="block text-sm font-medium mb-1">Machine Assignment</label>
              <select value={form.machine_assignment} onChange={set("machine_assignment")}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
                <option value="">Unassigned</option>
                {machineNames.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Notes</label>
          <textarea value={form.notes} onChange={set("notes")} rows={3} placeholder="Order notes..."
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary resize-none" />
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t border-border">
          <button onClick={() => navigate(-1)} className="px-4 py-2 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer">
            Cancel
          </button>
          <button onClick={handleSave} disabled={saving || !form.customer_id || !form.order_number.trim()}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium disabled:opacity-50 cursor-pointer">
            <Save size={14} /> {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
