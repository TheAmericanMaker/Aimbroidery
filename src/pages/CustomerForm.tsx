import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Save, Trash2 } from "lucide-react";
import { customerRepo } from "../lib/repositories";
import { useConfirm } from "../components/ConfirmDialog";
import { useToast } from "../components/Toast";

interface CustomerData {
  name: string;
  company: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
}

const empty: CustomerData = { name: "", company: "", email: "", phone: "", address: "", notes: "" };

export function CustomerForm() {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const [form, setForm] = useState<CustomerData>(empty);
  const [saving, setSaving] = useState(false);
  const confirm = useConfirm();
  const { addToast } = useToast();

  useEffect(() => {
    if (!isNew) {
      customerRepo.getById(Number(id))
        .then((row) => {
          if (row) setForm({ name: row.name, company: row.company || "", email: row.email || "", phone: row.phone || "", address: row.address || "", notes: row.notes || "" });
        });
    }
  }, [id, isNew]);

  function set(field: keyof CustomerData) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [field]: e.target.value }));
  }

  async function handleSave() {
    if (!form.name.trim()) { addToast("warning", "Customer name is required."); return; }
    setSaving(true);

    try {
      if (isNew) {
        const result = await customerRepo.create({
          name: form.name,
          company: form.company || null,
          email: form.email || null,
          phone: form.phone || null,
          address: form.address || null,
          notes: form.notes || null,
        });
        navigate(`/customers/${result.lastInsertId}`, { replace: true });
      } else {
        await customerRepo.update(Number(id), {
          name: form.name,
          company: form.company || null,
          email: form.email || null,
          phone: form.phone || null,
          address: form.address || null,
          notes: form.notes || null,
        });
        navigate(`/customers/${id}`, { replace: true });
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!(await confirm({ title: "Delete customer?", message: "It will be moved to Trash and can be recovered later.", confirmLabel: "Delete", variant: "danger" }))) return;
    await customerRepo.remove(Number(id));
    navigate("/customers", { replace: true });
  }

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4 cursor-pointer"
      >
        <ArrowLeft size={16} /> Back
      </button>

      <h1 className="text-2xl font-bold mb-6">{isNew ? "New Customer" : "Edit Customer"}</h1>

      <div className="bg-surface rounded-lg border border-border p-6 space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">Name *</label>
          <input
            type="text"
            value={form.name}
            onChange={set("name")}
            placeholder="Customer name"
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Company</label>
          <input
            type="text"
            value={form.company}
            onChange={set("company")}
            placeholder="Company name (optional)"
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Email</label>
            <input
              type="email"
              value={form.email}
              onChange={set("email")}
              placeholder="email@example.com"
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Phone</label>
            <input
              type="tel"
              value={form.phone}
              onChange={set("phone")}
              placeholder="(555) 555-5555"
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Address</label>
          <textarea
            value={form.address}
            onChange={set("address")}
            placeholder="Street address, city, state, zip"
            rows={2}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary resize-none"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Notes</label>
          <textarea
            value={form.notes}
            onChange={set("notes")}
            placeholder="Any notes about this customer..."
            rows={3}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary resize-none"
          />
        </div>

        <div className="flex items-center justify-between pt-4 border-t border-border">
          {!isNew && (
            <button
              onClick={handleDelete}
              className="flex items-center gap-1 text-sm text-danger hover:text-red-700 cursor-pointer"
            >
              <Trash2 size={14} /> Delete
            </button>
          )}
          <div className="flex items-center gap-2 ml-auto">
            <button
              onClick={() => navigate(-1)}
              className="px-4 py-2 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving || !form.name.trim()}
              className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium disabled:opacity-50 cursor-pointer"
            >
              <Save size={14} />
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
