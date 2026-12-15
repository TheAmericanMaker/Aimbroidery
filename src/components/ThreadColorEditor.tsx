import { useState, useEffect, useRef } from "react";
import { Plus, Trash2, Save, X, Wand2, Package, AlertTriangle } from "lucide-react";
import { designRepo, threadSpoolRepo } from "../lib/repositories";
import { lookupThreadColor, getSupportedBrands } from "../lib/threadColors";
import { lookupPantoneColor, formatPantoneCode } from "../lib/pantoneColors";

interface ThreadColor {
  id: number;
  needle_position: number;
  color_name: string;
  color_code: string | null;
  thread_brand: string | null;
  hex_color: string | null;
  notes: string | null;
  pantone_code: string | null;
}

interface InventorySpool {
  id: number;
  thread_brand: string;
  color_code: string;
  color_name: string;
  hex_color: string | null;
  quantity_on_hand: number;
  minimum_stock: number;
}

interface Props {
  profileId: number;
  profileName: string;
  variantLabel: string | null;
  colors: ThreadColor[];
  maxNeedles?: number;
  onUpdate: () => void;
  onDeleteProfile: () => void;
}

const emptyColor = {
  needle_position: 1,
  color_name: "",
  color_code: "",
  thread_brand: "",
  hex_color: "#000000",
  notes: "",
  pantone_code: "",
};

function stockStatus(spool: InventorySpool): { label: string; className: string } {
  if (spool.quantity_on_hand === 0) return { label: "Out", className: "text-danger" };
  if (spool.quantity_on_hand <= spool.minimum_stock) return { label: "Low", className: "text-warning" };
  return { label: "In Stock", className: "text-success" };
}

export function ThreadColorEditor({ profileId, profileName, variantLabel, colors, maxNeedles = 15, onUpdate, onDeleteProfile }: Props) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyColor);
  const [spools, setSpools] = useState<InventorySpool[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [pickerFilter, setPickerFilter] = useState("");
  const pickerRef = useRef<HTMLDivElement>(null);

  const isFormOpen = adding || editingId !== null;

  useEffect(() => {
    if (isFormOpen && spools.length === 0) {
      threadSpoolRepo.getAll().then((rows) => setSpools(rows as InventorySpool[]));
    }
  }, [isFormOpen]);

  // Close picker on outside click
  useEffect(() => {
    if (!showPicker) return;
    function handleClick(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setShowPicker(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showPicker]);

  const highestUsed = colors.length > 0 ? Math.max(...colors.map((c) => c.needle_position)) : 0;
  const displayCount = Math.max(maxNeedles, highestUsed);
  const colorByPosition = new Map(colors.map((c) => [c.needle_position, c]));
  const overLimitPositions = colors.filter((c) => c.needle_position > maxNeedles);

  function startAddAtPosition(pos: number) {
    setForm({ ...emptyColor, needle_position: pos });
    setAdding(true);
    setEditingId(null);
  }

  function startAdd() {
    // Find next unassigned position
    let next = 1;
    while (colorByPosition.has(next) && next <= displayCount) next++;
    setForm({ ...emptyColor, needle_position: next });
    setAdding(true);
    setEditingId(null);
    setShowPicker(false);
    setPickerFilter("");
  }

  function startEdit(c: ThreadColor) {
    setForm({
      needle_position: c.needle_position,
      color_name: c.color_name,
      color_code: c.color_code || "",
      thread_brand: c.thread_brand || "",
      hex_color: c.hex_color || "#000000",
      notes: c.notes || "",
      pantone_code: c.pantone_code || "",
    });
    setEditingId(c.id);
    setAdding(false);
    setShowPicker(false);
    setPickerFilter("");
  }

  function cancel() {
    setAdding(false);
    setEditingId(null);
    setForm(emptyColor);
    setShowPicker(false);
    setPickerFilter("");
  }

  function pickSpool(spool: InventorySpool) {
    setForm((f) => ({
      ...f,
      color_name: spool.color_name,
      color_code: spool.color_code,
      thread_brand: spool.thread_brand,
      hex_color: spool.hex_color || f.hex_color,
    }));
    setShowPicker(false);
    setPickerFilter("");
  }

  async function saveColor() {
    if (!form.color_name.trim()) return;

    if (editingId) {
      await designRepo.updateColor(editingId, {
        needle_position: form.needle_position,
        color_name: form.color_name,
        color_code: form.color_code || null,
        thread_brand: form.thread_brand || null,
        hex_color: form.hex_color || null,
        notes: form.notes || null,
        pantone_code: form.pantone_code || null,
      });
    } else {
      await designRepo.createColor({
        thread_profile_id: profileId,
        needle_position: form.needle_position,
        color_name: form.color_name,
        color_code: form.color_code || null,
        thread_brand: form.thread_brand || null,
        hex_color: form.hex_color || null,
        notes: form.notes || null,
        pantone_code: form.pantone_code || null,
      });
    }
    cancel();
    onUpdate();
  }

  async function deleteColor(colorId: number) {
    await designRepo.deleteColor(colorId);
    onUpdate();
  }

  const filteredSpools = spools.filter((s) => {
    const q = pickerFilter.toLowerCase();
    return !q || s.color_name.toLowerCase().includes(q) || s.color_code.toLowerCase().includes(q) || s.thread_brand.toLowerCase().includes(q);
  });

  // Auto-match indicator: brand+code lookup OR pantone lookup
  const hexAutoMatched = (() => {
    if (form.thread_brand && form.color_code) {
      return !!lookupThreadColor(form.thread_brand, form.color_code);
    }
    if (form.pantone_code) {
      return !!lookupPantoneColor(form.pantone_code);
    }
    return false;
  })();

  return (
    <div className="bg-surface-alt rounded p-3">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{profileName}</span>
          {variantLabel && <span className="text-xs text-text-muted">({variantLabel})</span>}
          <span className="text-xs text-text-muted">
            {colors.length}/{maxNeedles} needles used
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={startAdd} className="text-xs text-primary hover:text-primary-hover cursor-pointer flex items-center gap-1">
            <Plus size={12} /> Add Color
          </button>
          <button onClick={onDeleteProfile} className="text-xs text-danger hover:text-red-700 cursor-pointer">
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {overLimitPositions.length > 0 && (
        <div className="flex items-center gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-300 rounded px-2 py-1 mb-2">
          <AlertTriangle size={12} className="shrink-0" />
          <span>
            {overLimitPositions.length === 1
              ? `Needle #${overLimitPositions[0].needle_position} exceeds machine limit of ${maxNeedles}`
              : `${overLimitPositions.length} needles exceed machine limit of ${maxNeedles}`}
          </span>
        </div>
      )}

      {/* Needle grid */}
      <div className="space-y-0.5 mb-2">
        {Array.from({ length: displayCount }, (_, i) => i + 1).map((pos) => {
          const c = colorByPosition.get(pos);
          const isEditing = c && editingId === c.id;
          const overLimit = pos > maxNeedles;

          if (c) {
            return (
              <div key={pos} className={`flex items-center justify-between text-xs rounded px-2 py-1 border ${
                isEditing ? "border-primary bg-primary-light" :
                overLimit ? "border-amber-300 bg-amber-50" :
                "border-border bg-surface"
              }`}>
                <div className="flex items-center gap-2">
                  <span
                    className="w-4 h-4 rounded-sm inline-block border border-border shrink-0"
                    style={{ backgroundColor: c.hex_color || "#ccc" }}
                  />
                  <span className={`font-bold w-6 text-right ${overLimit ? "text-amber-700" : "text-text-muted"}`}>
                    {pos}
                  </span>
                  <span className="font-medium">{c.color_name}</span>
                  {c.thread_brand && <span className="text-text-muted">{c.thread_brand}</span>}
                  {c.color_code && <span className="text-text-muted">({c.color_code})</span>}
                  {c.pantone_code && (
                    <span className="text-text-muted font-mono">{formatPantoneCode(c.pantone_code)}</span>
                  )}
                  {c.notes && <span className="text-text-muted italic">— {c.notes}</span>}
                  {overLimit && <span title={`Exceeds ${maxNeedles}-needle machine limit`}><AlertTriangle size={10} className="text-amber-500" /></span>}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => startEdit(c)} className="text-text-muted hover:text-primary cursor-pointer px-1">Edit</button>
                  <button onClick={() => deleteColor(c.id)} className="text-text-muted hover:text-danger cursor-pointer px-1">
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            );
          } else {
            return (
              <div key={pos} className={`flex items-center justify-between text-xs rounded px-2 py-1 border border-dashed ${
                overLimit ? "border-amber-200 opacity-40" : "border-border opacity-50"
              }`}>
                <div className="flex items-center gap-2">
                  <span className="w-4 h-4 rounded-sm inline-block bg-surface-alt border border-border shrink-0" />
                  <span className="text-text-muted w-6 text-right font-bold">{pos}</span>
                  <span className="text-text-muted italic">unassigned</span>
                </div>
                <button
                  onClick={() => startAddAtPosition(pos)}
                  className="text-xs text-primary hover:text-primary-hover cursor-pointer opacity-0 group-hover:opacity-100 px-1"
                  title={`Assign color to needle ${pos}`}
                >
                  <Plus size={11} />
                </button>
              </div>
            );
          }
        })}
      </div>

      {/* Add/Edit form */}
      {isFormOpen && (
        <div className="border border-primary rounded p-2 bg-surface space-y-2 mt-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-text-muted">
              {editingId ? "Edit Color" : "Add Color"}
            </span>
            {/* Inventory picker toggle */}
            <div className="relative" ref={pickerRef}>
              <button
                onClick={() => setShowPicker((v) => !v)}
                className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover border border-primary rounded px-2 py-0.5 cursor-pointer"
              >
                <Package size={11} /> Pick from Inventory
              </button>

              {showPicker && (
                <div className="absolute right-0 top-full mt-1 z-50 bg-surface border border-border rounded shadow-lg w-72">
                  <div className="p-2 border-b border-border">
                    <input
                      autoFocus
                      type="text"
                      placeholder="Search by name, code, or brand..."
                      value={pickerFilter}
                      onChange={(e) => setPickerFilter(e.target.value)}
                      className="w-full border border-border rounded px-2 py-1 text-xs outline-none focus:border-primary"
                    />
                  </div>
                  <div className="max-h-52 overflow-y-auto">
                    {filteredSpools.length === 0 ? (
                      <p className="text-xs text-text-muted p-2">No spools found</p>
                    ) : (
                      filteredSpools.map((spool) => {
                        const { label, className } = stockStatus(spool);
                        return (
                          <button
                            key={spool.id}
                            onClick={() => pickSpool(spool)}
                            className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-surface-alt text-left cursor-pointer"
                          >
                            <span
                              className="w-4 h-4 rounded-full shrink-0 border border-border"
                              style={{ backgroundColor: spool.hex_color || "#ccc" }}
                            />
                            <span className="flex-1 min-w-0">
                              <span className="text-xs font-medium block truncate">{spool.color_name}</span>
                              <span className="text-xs text-text-muted">{spool.thread_brand} {spool.color_code}</span>
                            </span>
                            <span className={`text-xs shrink-0 ${className}`}>{label}</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                  <div className="p-1.5 border-t border-border">
                    <p className="text-xs text-text-muted text-center">Or fill in manually below</p>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-6 gap-2">
            <div>
              <label className="block text-xs text-text-muted mb-0.5">Needle #</label>
              <input type="number" min="1" value={form.needle_position}
                onChange={(e) => setForm((f) => ({ ...f, needle_position: parseInt(e.target.value) || 1 }))}
                className={`w-full border rounded px-2 py-1 text-xs outline-none focus:border-primary ${
                  form.needle_position > maxNeedles ? "border-amber-400 bg-amber-50" : "border-border"
                }`} />
              {form.needle_position > maxNeedles && (
                <p className="text-xs text-amber-600 mt-0.5">Exceeds {maxNeedles}</p>
              )}
            </div>
            <div className="col-span-2">
              <label className="block text-xs text-text-muted mb-0.5">Color Name *</label>
              <input type="text" value={form.color_name} placeholder="Royal Blue"
                onChange={(e) => setForm((f) => ({ ...f, color_name: e.target.value }))}
                className="w-full border border-border rounded px-2 py-1 text-xs outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-xs text-text-muted mb-0.5">Brand</label>
              <input type="text" value={form.thread_brand} placeholder="Madeira"
                list="thread-brands"
                onChange={(e) => {
                  const brand = e.target.value;
                  setForm((f) => {
                    const hex = lookupThreadColor(brand, f.color_code);
                    return { ...f, thread_brand: brand, ...(hex ? { hex_color: hex } : {}) };
                  });
                }}
                className="w-full border border-border rounded px-2 py-1 text-xs outline-none focus:border-primary" />
              <datalist id="thread-brands">
                {getSupportedBrands().map((b) => <option key={b} value={b} />)}
              </datalist>
            </div>
            <div>
              <label className="block text-xs text-text-muted mb-0.5">Code</label>
              <input type="text" value={form.color_code} placeholder="1177"
                onChange={(e) => {
                  const code = e.target.value;
                  setForm((f) => {
                    const hex = lookupThreadColor(f.thread_brand, code);
                    return { ...f, color_code: code, ...(hex ? { hex_color: hex } : {}) };
                  });
                }}
                className="w-full border border-border rounded px-2 py-1 text-xs outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-xs text-text-muted mb-0.5">Color</label>
              <div className="flex gap-1">
                <input type="color" value={form.hex_color}
                  onChange={(e) => setForm((f) => ({ ...f, hex_color: e.target.value }))}
                  className="flex-1 h-[26px] border border-border rounded cursor-pointer" />
                {hexAutoMatched && (
                  <span title="Auto-matched from database" className="flex items-center">
                    <Wand2 size={10} className="text-success" />
                  </span>
                )}
              </div>
            </div>
          </div>
          <p className="text-xs text-text-muted">Approximate Pantone® TCX matches (screen approximations, not official Pantone values). PANTONE® is a registered trademark of Pantone LLC. Aimbroidery is not affiliated with or endorsed by Pantone.</p>
          {/* Pantone row */}
          <div className="grid grid-cols-6 gap-2">
            <div className="col-span-2">
              <label className="block text-xs text-text-muted mb-0.5">Pantone® TCX code</label>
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
                className="w-full border border-border rounded px-2 py-1 text-xs outline-none focus:border-primary font-mono"
              />
            </div>
            <div className="col-span-4 flex items-end">
              <p className="text-xs text-text-muted pb-1">
                {form.pantone_code && lookupPantoneColor(form.pantone_code)
                  ? <span className="text-success flex items-center gap-1"><Wand2 size={10} /> Approximate Pantone® TCX match — swatch filled</span>
                  : form.pantone_code
                  ? "Pantone code stored as-is (not in lookup table — set hex manually)"
                  : "Optional: enter Pantone FHI/TCX code to auto-fill hex color"}
              </p>
            </div>
          </div>
          <div>
            <label className="block text-xs text-text-muted mb-0.5">Notes (optional)</label>
            <input type="text" value={form.notes} placeholder="e.g., substitute OK: Isacord 3622"
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className="w-full border border-border rounded px-2 py-1 text-xs outline-none focus:border-primary" />
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={cancel} className="flex items-center gap-1 text-xs px-2 py-1 border border-border rounded hover:bg-surface-alt cursor-pointer">
              <X size={11} /> Cancel
            </button>
            <button onClick={saveColor} disabled={!form.color_name.trim()}
              className="flex items-center gap-1 text-xs bg-primary text-white px-2 py-1 rounded hover:bg-primary-hover disabled:opacity-50 cursor-pointer">
              <Save size={11} /> {editingId ? "Update" : "Add"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
