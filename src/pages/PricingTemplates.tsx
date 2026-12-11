import { useEffect, useState } from "react";
import { ArrowLeft, Plus, Save, Trash2, Star, Calculator } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useConfirm } from "../components/ConfirmDialog";
import EmptyState from "../components/EmptyState";
import {
  getPricingTemplates,
  savePricingTemplate,
  deletePricingTemplate,
  calculatePrice,
  DEFAULT_APPLIQUE_PRICING,
  type PricingTemplate,
  type QuantityBreak,
  type AppliquePricing,
  type NumberPricing,
} from "../lib/pricing";

const PLACEMENTS = [
  "left chest", "right chest", "center chest", "full back",
  "upper back", "left sleeve", "right sleeve", "cap front", "cap back", "cap side",
];

interface FormState {
  id?: number;
  name: string;
  is_default: number;
  base_price: string;
  hat_base_price: string;
  stitch_threshold: string;
  overage_rate_per_1k: string;
  color_change_fee: string;
  min_price: string;
  puff_surcharge: string;
  specialty_garment_surcharge: string;
  tag_line_fee: string;
  individual_name_fee: string;
  rebagging_fee: string;
  special_thread_fee: string;
  quantity_breaks: QuantityBreak[];
  placement_fees: Record<string, number>;
  applique_pricing: AppliquePricing;
  notes: string;
}

const emptyForm: FormState = {
  name: "",
  is_default: 0,
  base_price: "5.00",
  hat_base_price: "5.50",
  stitch_threshold: "7000",
  overage_rate_per_1k: "0.45",
  color_change_fee: "0.00",
  min_price: "0.00",
  puff_surcharge: "2.00",
  specialty_garment_surcharge: "0.50",
  tag_line_fee: "2.75",
  individual_name_fee: "10.00",
  rebagging_fee: "0.50",
  special_thread_fee: "3.00",
  quantity_breaks: [],
  placement_fees: {},
  applique_pricing: { ...DEFAULT_APPLIQUE_PRICING },
  notes: "",
};

export function PricingTemplates() {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [templates, setTemplates] = useState<PricingTemplate[]>([]);
  const [editing, setEditing] = useState<FormState | null>(null);
  const [saved, setSaved] = useState(false);

  // Calculator preview
  const [calcStitches, setCalcStitches] = useState("8000");
  const [calcColors, setCalcColors] = useState("1");
  const [calcQty, setCalcQty] = useState("12");
  const [calcPlacement, setCalcPlacement] = useState("");
  const [calcIsHat, setCalcIsHat] = useState(false);

  useEffect(() => {
    loadTemplates();
  }, []);

  async function loadTemplates() {
    setTemplates(await getPricingTemplates());
  }

  function startNew() {
    setEditing({ ...emptyForm });
    setSaved(false);
  }

  function startEdit(t: PricingTemplate) {
    setEditing({
      id: t.id,
      name: t.name,
      is_default: t.is_default,
      base_price: t.base_price.toString(),
      hat_base_price: t.hat_base_price.toString(),
      stitch_threshold: t.stitch_threshold.toString(),
      overage_rate_per_1k: t.overage_rate_per_1k.toString(),
      color_change_fee: t.color_change_fee.toString(),
      min_price: t.min_price.toString(),
      puff_surcharge: t.puff_surcharge.toString(),
      specialty_garment_surcharge: t.specialty_garment_surcharge.toString(),
      tag_line_fee: t.tag_line_fee.toString(),
      individual_name_fee: t.individual_name_fee.toString(),
      rebagging_fee: t.rebagging_fee.toString(),
      special_thread_fee: t.special_thread_fee.toString(),
      quantity_breaks: [...t.quantity_breaks],
      placement_fees: { ...t.placement_fees },
      applique_pricing: {
        ...DEFAULT_APPLIQUE_PRICING,
        ...t.applique_pricing,
        number_pricing: t.applique_pricing?.number_pricing?.length
          ? t.applique_pricing.number_pricing.map((r) => ({ ...r }))
          : DEFAULT_APPLIQUE_PRICING.number_pricing.map((r) => ({ ...r })),
      },
      notes: t.notes || "",
    });
    setSaved(false);
  }

  async function handleSave() {
    if (!editing || !editing.name.trim()) return;
    await savePricingTemplate({
      id: editing.id,
      name: editing.name.trim(),
      is_default: editing.is_default,
      base_price: parseFloat(editing.base_price) || 0,
      hat_base_price: parseFloat(editing.hat_base_price) || 0,
      stitch_threshold: parseFloat(editing.stitch_threshold) || 7000,
      overage_rate_per_1k: parseFloat(editing.overage_rate_per_1k) || 0,
      price_per_1k_stitches: parseFloat(editing.overage_rate_per_1k) || 0,
      color_change_fee: parseFloat(editing.color_change_fee) || 0,
      min_price: parseFloat(editing.min_price) || 0,
      puff_surcharge: parseFloat(editing.puff_surcharge) || 0,
      specialty_garment_surcharge: parseFloat(editing.specialty_garment_surcharge) || 0,
      tag_line_fee: parseFloat(editing.tag_line_fee) || 0,
      individual_name_fee: parseFloat(editing.individual_name_fee) || 0,
      rebagging_fee: parseFloat(editing.rebagging_fee) || 0,
      special_thread_fee: parseFloat(editing.special_thread_fee) || 0,
      quantity_breaks: editing.quantity_breaks,
      placement_fees: editing.placement_fees,
      applique_pricing: editing.applique_pricing,
      notes: editing.notes || null,
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
    loadTemplates();
  }

  async function handleDelete(id: number) {
    if (!(await confirm({ title: "Delete pricing template?", message: "This template will be permanently removed.", confirmLabel: "Delete", variant: "danger" }))) return;
    await deletePricingTemplate(id);
    if (editing?.id === id) setEditing(null);
    loadTemplates();
  }

  function addBreak() {
    if (!editing) return;
    setEditing({
      ...editing,
      quantity_breaks: [...editing.quantity_breaks, { min_qty: 0, discount_percent: 0 }],
    });
  }

  function removeBreak(index: number) {
    if (!editing) return;
    setEditing({
      ...editing,
      quantity_breaks: editing.quantity_breaks.filter((_, i) => i !== index),
    });
  }

  function updateBreak(index: number, field: keyof QuantityBreak, value: string) {
    if (!editing) return;
    const breaks = [...editing.quantity_breaks];
    breaks[index] = { ...breaks[index], [field]: parseFloat(value) || 0 };
    setEditing({ ...editing, quantity_breaks: breaks });
  }

  function togglePlacementFee(placement: string) {
    if (!editing) return;
    const fees = { ...editing.placement_fees };
    if (placement in fees) {
      delete fees[placement];
    } else {
      fees[placement] = 0;
    }
    setEditing({ ...editing, placement_fees: fees });
  }

  function updatePlacementFee(placement: string, value: string) {
    if (!editing) return;
    setEditing({
      ...editing,
      placement_fees: { ...editing.placement_fees, [placement]: parseFloat(value) || 0 },
    });
  }

  // Live price preview using current form values
  const previewTemplate: PricingTemplate | null = editing
    ? {
        id: editing.id || 0,
        name: editing.name,
        is_default: editing.is_default,
        base_price: parseFloat(editing.base_price) || 0,
        hat_base_price: parseFloat(editing.hat_base_price) || 0,
        stitch_threshold: parseFloat(editing.stitch_threshold) || 7000,
        overage_rate_per_1k: parseFloat(editing.overage_rate_per_1k) || 0,
        price_per_1k_stitches: parseFloat(editing.overage_rate_per_1k) || 0,
        color_change_fee: parseFloat(editing.color_change_fee) || 0,
        min_price: parseFloat(editing.min_price) || 0,
        puff_surcharge: parseFloat(editing.puff_surcharge) || 0,
        specialty_garment_surcharge: parseFloat(editing.specialty_garment_surcharge) || 0,
        tag_line_fee: parseFloat(editing.tag_line_fee) || 0,
        individual_name_fee: parseFloat(editing.individual_name_fee) || 0,
        rebagging_fee: parseFloat(editing.rebagging_fee) || 0,
        special_thread_fee: parseFloat(editing.special_thread_fee) || 0,
        quantity_breaks: editing.quantity_breaks,
        placement_fees: editing.placement_fees,
        applique_pricing: editing.applique_pricing,
        notes: editing.notes,
      }
    : null;

  function updateApplique(field: keyof Omit<AppliquePricing, "number_pricing">, value: string) {
    if (!editing) return;
    setEditing({
      ...editing,
      applique_pricing: { ...editing.applique_pricing, [field]: parseFloat(value) || 0 },
    });
  }

  function updateNumberPricing(index: number, field: keyof NumberPricing, value: string) {
    if (!editing) return;
    const rows = editing.applique_pricing.number_pricing.map((r, i) =>
      i === index ? { ...r, [field]: field === "label" ? value : (parseFloat(value) || 0) } : r
    );
    setEditing({ ...editing, applique_pricing: { ...editing.applique_pricing, number_pricing: rows } });
  }

  const preview = previewTemplate
    ? calculatePrice(
        previewTemplate,
        parseInt(calcStitches) || 0,
        parseInt(calcColors) || 1,
        parseInt(calcQty) || 1,
        calcPlacement || undefined,
        calcIsHat
      )
    : null;

  function field(key: keyof FormState) {
    return (e: React.ChangeEvent<HTMLInputElement>) =>
      setEditing((prev) => prev ? { ...prev, [key]: e.target.value } : prev);
  }

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <button onClick={() => navigate("/settings")} className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4 cursor-pointer">
        <ArrowLeft size={16} /> Settings
      </button>

      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Pricing Templates</h1>
        <button onClick={startNew}
          className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium cursor-pointer">
          <Plus size={14} /> New Template
        </button>
      </div>

      <div className="grid grid-cols-3 gap-6">
        {/* Template list */}
        <div className="space-y-2">
          {templates.length === 0 && !editing && (
            <EmptyState icon={Calculator} title="No pricing templates yet" description="Create a template to auto-calculate embroidery pricing." />
          )}
          {templates.map((t) => (
            <button
              key={t.id}
              onClick={() => startEdit(t)}
              className={`w-full text-left px-4 py-3 rounded-lg border transition-colors cursor-pointer ${
                editing?.id === t.id
                  ? "bg-primary/5 border-primary"
                  : "bg-surface border-border hover:bg-surface-alt"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-sm">{t.name}</span>
                {t.is_default === 1 && <Star size={12} className="text-warning fill-warning" />}
              </div>
              <div className="text-xs text-text-muted mt-0.5">
                ${t.base_price.toFixed(2)} / ${t.hat_base_price.toFixed(2)} hat · +${t.overage_rate_per_1k.toFixed(2)}/1K over {(t.stitch_threshold / 1000).toFixed(0)}K
              </div>
            </button>
          ))}
        </div>

        {/* Editor */}
        <div className="col-span-2">
          {editing ? (
            <div className="bg-surface rounded-lg border border-border p-5 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">{editing.id ? "Edit Template" : "New Template"}</h2>
                <div className="flex items-center gap-2">
                  {editing.id && (
                    <button onClick={() => handleDelete(editing.id!)}
                      className="text-xs text-danger hover:text-red-700 cursor-pointer flex items-center gap-1">
                      <Trash2 size={12} /> Delete
                    </button>
                  )}
                </div>
              </div>

              {/* Name & default */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">Template Name *</label>
                  <input type="text" value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    placeholder="e.g., Standard Embroidery"
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                </div>
                <div className="flex items-end">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={editing.is_default === 1}
                      onChange={(e) => setEditing({ ...editing, is_default: e.target.checked ? 1 : 0 })}
                      className="cursor-pointer" />
                    Default template (auto-selected in orders)
                  </label>
                </div>
              </div>

              {/* Base prices */}
              <div>
                <label className="block text-xs font-semibold text-text-muted uppercase tracking-wide mb-2">Base Prices</label>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Regular Garments ($)</label>
                    <input type="number" step="0.01" value={editing.base_price}
                      onChange={field("base_price")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                    <p className="text-xs text-text-muted mt-0.5">Shirts, polos, bags, etc.</p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Hats & Beanies ($)</label>
                    <input type="number" step="0.01" value={editing.hat_base_price}
                      onChange={field("hat_base_price")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                    <p className="text-xs text-text-muted mt-0.5">Structured caps, beanies</p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Stitch Threshold</label>
                    <input type="number" step="100" value={editing.stitch_threshold}
                      onChange={field("stitch_threshold")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                    <p className="text-xs text-text-muted mt-0.5">Stitches in base price</p>
                  </div>
                </div>
              </div>

              {/* Per-stitch & other rates */}
              <div>
                <label className="block text-xs font-semibold text-text-muted uppercase tracking-wide mb-2">Per-Stitch & Other Rates</label>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Overage (per 1K stitches, $)</label>
                    <input type="number" step="0.01" value={editing.overage_rate_per_1k}
                      onChange={field("overage_rate_per_1k")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                    <p className="text-xs text-text-muted mt-0.5">Above threshold</p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Color Change Fee ($)</label>
                    <input type="number" step="0.01" value={editing.color_change_fee}
                      onChange={field("color_change_fee")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Minimum Price ($)</label>
                    <input type="number" step="0.01" value={editing.min_price}
                      onChange={field("min_price")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                  </div>
                </div>
              </div>

              {/* Add-on fees */}
              <div>
                <label className="block text-xs font-semibold text-text-muted uppercase tracking-wide mb-2">Add-On Fees (reference rates)</label>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Puff / 3D Embroidery ($ / garment)</label>
                    <input type="number" step="0.01" value={editing.puff_surcharge}
                      onChange={field("puff_surcharge")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Specialty Garment ($ / garment)</label>
                    <input type="number" step="0.01" value={editing.specialty_garment_surcharge}
                      onChange={field("specialty_garment_surcharge")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                    <p className="text-xs text-text-muted mt-0.5">Bucket/foam hats, performance</p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Tag Line ($ / location)</label>
                    <input type="number" step="0.01" value={editing.tag_line_fee}
                      onChange={field("tag_line_fee")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                    <p className="text-xs text-text-muted mt-0.5">Back / side of hats</p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Individual Name ($ / name)</label>
                    <input type="number" step="0.01" value={editing.individual_name_fee}
                      onChange={field("individual_name_fee")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                    <p className="text-xs text-text-muted mt-0.5">Setup included, stock fonts</p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Re-Bagging ($ / garment)</label>
                    <input type="number" step="0.01" value={editing.rebagging_fee}
                      onChange={field("rebagging_fee")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Special Thread Color ($ / color)</label>
                    <input type="number" step="0.01" value={editing.special_thread_fee}
                      onChange={field("special_thread_fee")}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                    <p className="text-xs text-text-muted mt-0.5">Flat fee per color ordered</p>
                  </div>
                </div>
              </div>

              {/* Quantity breaks */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-text-muted uppercase tracking-wide">Quantity Breaks</label>
                  <button onClick={addBreak}
                    className="text-xs text-primary hover:text-primary-hover cursor-pointer flex items-center gap-1">
                    <Plus size={10} /> Add Break
                  </button>
                </div>
                {editing.quantity_breaks.length === 0 && (
                  <p className="text-xs text-text-muted">No quantity discounts configured</p>
                )}
                <div className="space-y-1">
                  {editing.quantity_breaks.map((b, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input type="number" min="1" value={b.min_qty || ""}
                        onChange={(e) => updateBreak(i, "min_qty", e.target.value)}
                        placeholder="Min qty"
                        className="w-24 border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary" />
                      <span className="text-xs text-text-muted">+ units:</span>
                      <input type="number" step="0.5" value={b.discount_percent || ""}
                        onChange={(e) => updateBreak(i, "discount_percent", e.target.value)}
                        placeholder="Discount %"
                        className="w-24 border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary" />
                      <span className="text-xs text-text-muted">% off</span>
                      <button onClick={() => removeBreak(i)}
                        className="text-text-muted hover:text-danger cursor-pointer">
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Placement surcharges */}
              <div>
                <label className="block text-xs font-semibold text-text-muted uppercase tracking-wide mb-2">Placement Surcharges</label>
                <div className="flex flex-wrap gap-2">
                  {PLACEMENTS.map((p) => {
                    const active = p in editing.placement_fees;
                    return (
                      <div key={p} className="flex items-center gap-1">
                        <button
                          onClick={() => togglePlacementFee(p)}
                          className={`text-xs px-2 py-1 rounded border cursor-pointer ${
                            active ? "bg-primary/10 border-primary text-primary" : "border-border hover:bg-surface-alt"
                          }`}
                        >
                          {p}
                        </button>
                        {active && (
                          <input type="number" step="0.25" value={editing.placement_fees[p] || ""}
                            onChange={(e) => updatePlacementFee(p, e.target.value)}
                            placeholder="$0"
                            className="w-16 border border-border rounded px-1.5 py-0.5 text-xs outline-none focus:border-primary" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Appliqué pricing */}
              <div>
                <label className="block text-xs font-semibold text-text-muted uppercase tracking-wide mb-2">Appliqué Pricing</label>
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-3">
                  <p className="text-xs text-amber-700">Pricing for appliqué decoration work. Used as a reference when quoting appliqué orders.</p>

                  <div>
                    <p className="text-xs font-medium mb-1 text-text-muted">2" Names</p>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-xs text-text-muted mb-0.5">1-Color Base ($)</label>
                        <input type="number" step="0.01" value={editing.applique_pricing.names_2inch_1color_base || ""}
                          onChange={(e) => updateApplique("names_2inch_1color_base", e.target.value)}
                          placeholder="10.00"
                          className="w-full border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary bg-surface" />
                      </div>
                      <div>
                        <label className="block text-xs text-text-muted mb-0.5">+ per Letter ($)</label>
                        <input type="number" step="0.01" value={editing.applique_pricing.names_2inch_1color_per_letter || ""}
                          onChange={(e) => updateApplique("names_2inch_1color_per_letter", e.target.value)}
                          placeholder="0.50"
                          className="w-full border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary bg-surface" />
                      </div>
                      <div>
                        <label className="block text-xs text-text-muted mb-0.5">2-Color per Name ($)</label>
                        <input type="number" step="0.01" value={editing.applique_pricing.names_2inch_2color_per_name || ""}
                          onChange={(e) => updateApplique("names_2inch_2color_per_name", e.target.value)}
                          placeholder="20.00"
                          className="w-full border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary bg-surface" />
                      </div>
                    </div>
                    <p className="text-xs text-text-muted mt-1">1-color = non-connected; 2-color = connected/outline</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs text-text-muted mb-0.5">Nameplates each ($)</label>
                      <input type="number" step="0.01" value={editing.applique_pricing.nameplate_price || ""}
                        onChange={(e) => updateApplique("nameplate_price", e.target.value)}
                        placeholder="15.50"
                        className="w-full border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary bg-surface" />
                      <p className="text-xs text-text-muted mt-0.5">Includes 1-layer name</p>
                    </div>
                    <div>
                      <label className="block text-xs text-text-muted mb-0.5">Digitizing Surcharge ($)</label>
                      <input type="number" step="0.01" value={editing.applique_pricing.digitizing_surcharge || ""}
                        onChange={(e) => updateApplique("digitizing_surcharge", e.target.value)}
                        placeholder="10.00"
                        className="w-full border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary bg-surface" />
                      <p className="text-xs text-text-muted mt-0.5">Added on top of standard digitizing fee</p>
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-medium mb-1 text-text-muted">Numbers Pricing (by height)</p>
                    <div className="space-y-1">
                      <div className="grid grid-cols-3 gap-2 text-xs text-text-muted font-medium px-1">
                        <span>Height Range</span>
                        <span>1-Color ($)</span>
                        <span>2-Color ($)</span>
                      </div>
                      {editing.applique_pricing.number_pricing.map((row, i) => (
                        <div key={i} className="grid grid-cols-3 gap-2">
                          <input type="text" value={row.label}
                            onChange={(e) => updateNumberPricing(i, "label", e.target.value)}
                            className="border border-border rounded px-2 py-1 text-xs outline-none focus:border-primary bg-surface" />
                          <input type="number" step="0.01" value={row.price_1color || ""}
                            onChange={(e) => updateNumberPricing(i, "price_1color", e.target.value)}
                            placeholder="0.00"
                            className="border border-border rounded px-2 py-1 text-xs outline-none focus:border-primary bg-surface" />
                          <input type="number" step="0.01" value={row.price_2color || ""}
                            onChange={(e) => updateNumberPricing(i, "price_2color", e.target.value)}
                            placeholder="0.00"
                            className="border border-border rounded px-2 py-1 text-xs outline-none focus:border-primary bg-surface" />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-medium mb-1">Notes</label>
                <input type="text" value={editing.notes}
                  onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                  placeholder="Internal notes about this template..."
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
              </div>

              {/* Live price preview */}
              <div className="bg-surface-alt rounded-lg p-4">
                <h3 className="text-xs font-semibold text-text-muted uppercase tracking-wide mb-2 flex items-center gap-1">
                  <Calculator size={12} /> Price Preview
                </h3>
                <div className="grid grid-cols-5 gap-2 mb-3">
                  <div>
                    <label className="block text-xs text-text-muted mb-0.5">Stitches</label>
                    <input type="number" value={calcStitches} onChange={(e) => setCalcStitches(e.target.value)}
                      className="w-full border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary bg-surface" />
                  </div>
                  <div>
                    <label className="block text-xs text-text-muted mb-0.5">Colors</label>
                    <input type="number" value={calcColors} onChange={(e) => setCalcColors(e.target.value)}
                      className="w-full border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary bg-surface" />
                  </div>
                  <div>
                    <label className="block text-xs text-text-muted mb-0.5">Quantity</label>
                    <input type="number" value={calcQty} onChange={(e) => setCalcQty(e.target.value)}
                      className="w-full border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary bg-surface" />
                  </div>
                  <div>
                    <label className="block text-xs text-text-muted mb-0.5">Placement</label>
                    <select value={calcPlacement} onChange={(e) => setCalcPlacement(e.target.value)}
                      className="w-full border border-border rounded px-2 py-1 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
                      <option value="">None</option>
                      {PLACEMENTS.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                  <div className="flex items-end">
                    <label className="flex items-center gap-1.5 text-xs cursor-pointer pb-1.5">
                      <input type="checkbox" checked={calcIsHat} onChange={(e) => setCalcIsHat(e.target.checked)}
                        className="cursor-pointer" />
                      Hat / Beanie
                    </label>
                  </div>
                </div>
                {preview && (
                  <div>
                    <div className="space-y-0.5">
                      {preview.breakdown.map((line, i) => (
                        <p key={i} className="text-xs text-text-muted">{line}</p>
                      ))}
                    </div>
                    <p className="text-lg font-bold mt-2">
                      ${preview.pricePerUnit.toFixed(2)} <span className="text-sm font-normal text-text-muted">per unit</span>
                    </p>
                    {parseInt(calcQty) > 1 && (
                      <p className="text-sm text-text-muted">
                        Total: ${(preview.pricePerUnit * parseInt(calcQty)).toFixed(2)} ({calcQty} units)
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <button onClick={() => setEditing(null)}
                  className="border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer">
                  Cancel
                </button>
                <button onClick={handleSave} disabled={!editing.name.trim()}
                  className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium disabled:opacity-50 cursor-pointer">
                  {saved ? <><Save size={14} /> Saved!</> : <><Save size={14} /> Save Template</>}
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-surface rounded-lg border border-border p-8 text-center text-text-muted">
              <Calculator size={32} className="mx-auto mb-3 opacity-50" />
              <p className="text-sm mb-1">Select a template to edit or create a new one</p>
              <p className="text-xs">Templates define base prices per garment type, stitch thresholds, overage rates, and add-on fees</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
