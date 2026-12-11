import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Save } from "lucide-react";
import { designRepo, customerRepo } from "../lib/repositories";
import { useToast } from "../components/Toast";

interface CustomerOption {
  id: number;
  name: string;
  company: string | null;
}

interface DesignData {
  name: string;
  customer_id: number | null;
  description: string;
  placement: string;
  width_inches: string;
  height_inches: string;
  stitch_count: string;
  status: string;
  notes: string;
  decoration_type: string;
  applique_type: string;
  applique_material: string;
  applique_colors: string;
}

const statuses = ["draft", "in_revision", "approved", "production_ready"];
const placements = ["left chest", "right chest", "center chest", "full back", "upper back", "left sleeve", "right sleeve", "cap front", "cap back", "cap side"];

export function DesignForm() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<DesignData>({
    name: "",
    customer_id: null,
    description: "",
    placement: "",
    width_inches: "",
    height_inches: "",
    stitch_count: "",
    status: "draft",
    notes: "",
    decoration_type: "embroidery",
    applique_type: "",
    applique_material: "",
    applique_colors: "",
  });

  useEffect(() => {
    customerRepo.getOptions().then(setCustomers);

    if (isNew) {
      const customerId = searchParams.get("customer");
      if (customerId) setForm((f) => ({ ...f, customer_id: Number(customerId) }));
    } else {
      loadDesign();
    }
  }, [id, isNew]);

  async function loadDesign() {
    const row = await designRepo.getById(Number(id));
    if (row) {
      setForm({
        name: row.name,
        customer_id: row.customer_id,
        description: row.description || "",
        placement: row.placement || "",
        width_inches: row.width_inches?.toString() || "",
        height_inches: row.height_inches?.toString() || "",
        stitch_count: row.stitch_count?.toString() || "",
        status: row.status,
        notes: row.notes || "",
        decoration_type: row.decoration_type || "embroidery",
        applique_type: row.applique_type || "",
        applique_material: row.applique_material || "",
        applique_colors: row.applique_colors || "",
      });
    }
  }

  function set(field: keyof DesignData) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [field]: e.target.value }));
  }

  async function handleSave() {
    if (!form.name.trim()) { addToast("warning", "Design name is required."); return; }
    setSaving(true);

    try {
      const isApplique = form.decoration_type === "applique" || form.decoration_type === "both";
      if (isNew) {
        const result = await designRepo.create({
            name: form.name,
            customer_id: form.customer_id,
            description: form.description || null,
            placement: form.placement || null,
            width_inches: parseFloat(form.width_inches) || null,
            height_inches: parseFloat(form.height_inches) || null,
            stitch_count: parseInt(form.stitch_count) || null,
            status: form.status,
            notes: form.notes || null,
            decoration_type: form.decoration_type,
            applique_type: isApplique ? (form.applique_type || null) : null,
            applique_material: isApplique ? (form.applique_material || null) : null,
            applique_colors: isApplique ? (form.applique_colors || null) : null,
        });
        // Auto-create version 1
        await designRepo.createVersion(result.lastInsertId, 1, "Initial version");
        navigate(`/designs/${result.lastInsertId}`, { replace: true });
      } else {
        await designRepo.update(Number(id), {
            name: form.name,
            customer_id: form.customer_id,
            description: form.description || null,
            placement: form.placement || null,
            width_inches: parseFloat(form.width_inches) || null,
            height_inches: parseFloat(form.height_inches) || null,
            stitch_count: parseInt(form.stitch_count) || null,
            status: form.status,
            notes: form.notes || null,
            decoration_type: form.decoration_type,
            applique_type: isApplique ? (form.applique_type || null) : null,
            applique_material: isApplique ? (form.applique_material || null) : null,
            applique_colors: isApplique ? (form.applique_colors || null) : null,
        });
        navigate(`/designs/${id}`, { replace: true });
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

      <h1 className="text-2xl font-bold mb-6">{isNew ? "New Design" : "Edit Design"}</h1>

      <div className="bg-surface rounded-lg border border-border p-6 space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">Design Name *</label>
          <input type="text" value={form.name} onChange={set("name")} placeholder="e.g., Acme Corp Logo - Left Chest"
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Customer</label>
          <select
            value={form.customer_id ?? ""}
            onChange={(e) => setForm((f) => ({ ...f, customer_id: e.target.value ? Number(e.target.value) : null }))}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer"
          >
            <option value="">Stock / shared design</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.name}{c.company ? ` (${c.company})` : ""}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Placement</label>
            <select value={form.placement} onChange={set("placement")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
              <option value="">Select placement...</option>
              {placements.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Status</label>
            <select value={form.status} onChange={set("status")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
              {statuses.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Decoration Type</label>
          <select value={form.decoration_type} onChange={set("decoration_type")}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
            <option value="embroidery">Embroidery</option>
            <option value="applique">Appliqué</option>
            <option value="both">Both (Embroidery + Appliqué)</option>
          </select>
        </div>

        {(form.decoration_type === "applique" || form.decoration_type === "both") && (
          <div className="bg-surface-alt rounded-lg border border-border p-4 space-y-3">
            <h3 className="text-xs font-semibold text-text-muted uppercase tracking-wide">Appliqué Details</h3>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Appliqué Type</label>
                <select value={form.applique_type} onChange={set("applique_type")}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
                  <option value="">Select type...</option>
                  <option value="clean_cut">Clean Cut with Zig Stitch</option>
                  <option value="distressed">Distressed / Frayed Edge</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Appliqué Material</label>
                <input type="text" value={form.applique_material} onChange={set("applique_material")}
                  placeholder="e.g., felt, twill, fleece..."
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Appliqué Colors</label>
              <input type="text" value={form.applique_colors} onChange={set("applique_colors")}
                placeholder="e.g., Navy twill + White tackle twill"
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Width (inches)</label>
            <input type="number" step="0.1" value={form.width_inches} onChange={set("width_inches")} placeholder="3.5"
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Height (inches)</label>
            <input type="number" step="0.1" value={form.height_inches} onChange={set("height_inches")} placeholder="3.5"
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Stitch Count</label>
            <input type="number" value={form.stitch_count} onChange={set("stitch_count")} placeholder="12000"
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Description</label>
          <textarea value={form.description} onChange={set("description")} rows={2} placeholder="Brief description of the design..."
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary resize-none" />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Notes</label>
          <textarea value={form.notes} onChange={set("notes")} rows={3} placeholder="Design notes, special instructions..."
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary resize-none" />
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t border-border">
          <button onClick={() => navigate(-1)} className="px-4 py-2 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer">Cancel</button>
          <button onClick={handleSave} disabled={saving || !form.name.trim()}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium disabled:opacity-50 cursor-pointer">
            <Save size={14} /> {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
