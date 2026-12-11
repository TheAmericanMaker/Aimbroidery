import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Upload, Check, AlertTriangle, FileText } from "lucide-react";
import { parseCSV } from "../lib/csvParser";
import { customerRepo, orderRepo, threadSpoolRepo, supplyRepo } from "../lib/repositories";
import type { SupplyCategory } from "../lib/repositories/supplyRepository";

type ImportType = "customers" | "orders" | "thread_stock" | "supplies";

const CUSTOMER_FIELDS = [
  { key: "name", label: "Name", required: true },
  { key: "company", label: "Company" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "address", label: "Address" },
  { key: "notes", label: "Notes" },
];

const ORDER_FIELDS = [
  { key: "order_number", label: "Order Number", required: true },
  { key: "customer_name", label: "Customer Name", required: true },
  { key: "status", label: "Status" },
  { key: "order_date", label: "Order Date" },
  { key: "due_date", label: "Due Date" },
  { key: "garment_type", label: "Garment Type" },
  { key: "garment_color", label: "Garment Color" },
  { key: "quantity", label: "Quantity" },
  { key: "price_per_unit", label: "Price per Unit" },
  { key: "notes", label: "Notes" },
];

const THREAD_FIELDS = [
  { key: "thread_brand", label: "Brand", required: true },
  { key: "color_code", label: "Color Code", required: true },
  { key: "color_name", label: "Color Name", required: true },
  { key: "hex_color", label: "Hex Color" },
  { key: "pantone_code", label: "Pantone Code" },
  { key: "quantity_on_hand", label: "Quantity on Hand" },
  { key: "minimum_stock", label: "Minimum Stock" },
  { key: "spool_size", label: "Spool Size" },
  { key: "cost_per_spool", label: "Cost per Spool" },
  { key: "supplier", label: "Supplier" },
  { key: "notes", label: "Notes" },
];

const SUPPLY_FIELDS = [
  { key: "category", label: "Category", required: true },
  { key: "name", label: "Name", required: true },
  { key: "brand", label: "Brand" },
  { key: "sku", label: "SKU" },
  { key: "variant", label: "Variant" },
  { key: "quantity_on_hand", label: "Quantity on Hand" },
  { key: "minimum_stock", label: "Minimum Stock" },
  { key: "unit", label: "Unit" },
  { key: "cost_per_unit", label: "Cost per Unit" },
  { key: "supplier", label: "Supplier" },
  { key: "notes", label: "Notes" },
];

export function DataImport() {
  const navigate = useNavigate();
  const [importType, setImportType] = useState<ImportType>("customers");
  const [csvData, setCsvData] = useState<{ headers: string[]; rows: Record<string, string>[] } | null>(null);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{ imported: number; skipped: number; errors: string[] } | null>(null);
  const [fileName, setFileName] = useState("");

  const fieldMap = { customers: CUSTOMER_FIELDS, orders: ORDER_FIELDS, thread_stock: THREAD_FIELDS, supplies: SUPPLY_FIELDS };
  const fields = fieldMap[importType];

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setResult(null);

    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      const parsed = parseCSV(text);
      setCsvData(parsed);

      // Auto-map columns by fuzzy matching
      const map: Record<string, string> = {};
      for (const field of fields) {
        const match = parsed.headers.find((h) => {
          const lower = h.toLowerCase().replace(/[_\s-]/g, "");
          const target = field.key.toLowerCase().replace(/[_\s-]/g, "");
          return lower === target || lower.includes(target) || target.includes(lower);
        });
        if (match) map[field.key] = match;
      }
      setColumnMap(map);
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  function mapColumn(fieldKey: string, csvHeader: string) {
    setColumnMap((m) => {
      const updated = { ...m };
      if (csvHeader) {
        updated[fieldKey] = csvHeader;
      } else {
        delete updated[fieldKey];
      }
      return updated;
    });
  }

  async function handleImport() {
    if (!csvData) return;
    setImporting(true);
    const errors: string[] = [];
    let imported = 0;
    let skipped = 0;

    for (let i = 0; i < csvData.rows.length; i++) {
      const row = csvData.rows[i];
      try {
        if (importType === "customers") {
          const name = row[columnMap.name]?.trim();
          if (!name) {
            skipped++;
            continue;
          }
          await customerRepo.create({
            name,
            company: row[columnMap.company]?.trim() || null,
            email: row[columnMap.email]?.trim() || null,
            phone: row[columnMap.phone]?.trim() || null,
            address: row[columnMap.address]?.trim() || null,
            notes: row[columnMap.notes]?.trim() || null,
          });
          imported++;
        } else if (importType === "orders") {
          const orderNumber = row[columnMap.order_number]?.trim();
          const customerName = row[columnMap.customer_name]?.trim();
          if (!orderNumber || !customerName) {
            skipped++;
            continue;
          }

          // Find or create customer
          let customerId: number;
          const existing = await customerRepo.findByName(customerName);
          if (existing) {
            customerId = existing.id;
          } else {
            const result = await customerRepo.create({
              name: customerName,
              company: null,
              email: null,
              phone: null,
              address: null,
              notes: null,
            });
            customerId = result.lastInsertId;
          }

          const qty = parseInt(row[columnMap.quantity]) || 1;
          const ppu = parseFloat(row[columnMap.price_per_unit]) || null;
          const status = row[columnMap.status]?.trim() || "quote";

          await orderRepo.importOrder(
            orderNumber,
            customerId,
            status,
            row[columnMap.order_date]?.trim() || new Date().toISOString().split("T")[0],
            row[columnMap.due_date]?.trim() || null,
            row[columnMap.garment_type]?.trim() || null,
            row[columnMap.garment_color]?.trim() || null,
            qty,
            ppu,
            ppu ? ppu * qty : null,
            row[columnMap.notes]?.trim() || null,
          );
          imported++;
        } else if (importType === "thread_stock") {
          const brand = row[columnMap.thread_brand]?.trim();
          const code = row[columnMap.color_code]?.trim();
          const name = row[columnMap.color_name]?.trim();
          if (!brand || !code || !name) { skipped++; continue; }
          await threadSpoolRepo.create({
            thread_brand: brand,
            color_code: code,
            color_name: name,
            hex_color: row[columnMap.hex_color]?.trim() || null,
            pantone_code: row[columnMap.pantone_code]?.trim() || null,
            quantity_on_hand: parseInt(row[columnMap.quantity_on_hand]) || 0,
            minimum_stock: parseInt(row[columnMap.minimum_stock]) || 1,
            spool_size: row[columnMap.spool_size]?.trim() || null,
            cost_per_spool: parseFloat(row[columnMap.cost_per_spool]) || null,
            supplier: row[columnMap.supplier]?.trim() || null,
            notes: row[columnMap.notes]?.trim() || null,
          });
          imported++;
        } else if (importType === "supplies") {
          const category = row[columnMap.category]?.trim().toLowerCase() as SupplyCategory;
          const name = row[columnMap.name]?.trim();
          if (!category || !name) { skipped++; continue; }
          const validCategories = ["stabilizer", "bobbin", "needle", "applique_material", "blank_garment", "other"];
          await supplyRepo.create({
            category: validCategories.includes(category) ? category : "other",
            name,
            brand: row[columnMap.brand]?.trim() || null,
            sku: row[columnMap.sku]?.trim() || null,
            variant: row[columnMap.variant]?.trim() || null,
            quantity_on_hand: parseFloat(row[columnMap.quantity_on_hand]) || 0,
            minimum_stock: parseFloat(row[columnMap.minimum_stock]) || 0,
            unit: row[columnMap.unit]?.trim() || "each",
            cost_per_unit: parseFloat(row[columnMap.cost_per_unit]) || null,
            supplier: row[columnMap.supplier]?.trim() || null,
            notes: row[columnMap.notes]?.trim() || null,
          });
          imported++;
        }
      } catch (err: any) {
        errors.push(`Row ${i + 2}: ${err.message || err}`);
        skipped++;
      }
    }

    setResult({ imported, skipped, errors });
    setImporting(false);
  }

  const requiredMapped = fields
    .filter((f) => f.required)
    .every((f) => columnMap[f.key]);

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <button onClick={() => navigate("/settings")} className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4 cursor-pointer">
        <ArrowLeft size={16} /> Settings
      </button>

      <h1 className="text-2xl font-bold mb-6">Import Data</h1>

      {/* Step 1: Choose import type */}
      <div className="bg-surface rounded-lg border border-border p-5 space-y-4">
        <div>
          <label className="block text-sm font-medium mb-2">What are you importing?</label>
          <div className="flex gap-2">
            {(["customers", "orders", "thread_stock", "supplies"] as ImportType[]).map((type) => (
              <button
                key={type}
                onClick={() => { setImportType(type); setCsvData(null); setResult(null); setColumnMap({}); }}
                className={`px-4 py-2 rounded-lg text-sm font-medium cursor-pointer border transition-colors ${
                  importType === type ? "bg-primary text-white border-primary" : "border-border hover:bg-surface-alt"
                }`}
              >
                {type === "thread_stock" ? "Thread Stock" : type === "supplies" ? "Supplies" : type.charAt(0).toUpperCase() + type.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {/* Step 2: Upload CSV */}
        <div>
          <label className="block text-sm font-medium mb-2">Upload CSV File</label>
          <label className="flex items-center gap-2 border-2 border-dashed border-border rounded-lg p-6 cursor-pointer hover:border-primary hover:bg-surface-alt/50 transition-colors text-center justify-center">
            <Upload size={18} className="text-text-muted" />
            <span className="text-sm text-text-muted">
              {fileName ? fileName : "Click to select a CSV file..."}
            </span>
            <input type="file" accept=".csv,.txt" onChange={handleFileSelect} className="hidden" />
          </label>
        </div>

        {/* Step 3: Map columns */}
        {csvData && (
          <>
            <div>
              <h3 className="text-sm font-medium mb-2">
                Map CSV Columns
                <span className="text-xs text-text-muted ml-2">({csvData.rows.length} rows found)</span>
              </h3>
              <div className="space-y-2">
                {fields.map((field) => (
                  <div key={field.key} className="flex items-center gap-3">
                    <span className={`text-sm w-36 ${field.required ? "font-medium" : "text-text-muted"}`}>
                      {field.label}{field.required ? " *" : ""}
                    </span>
                    <select
                      value={columnMap[field.key] || ""}
                      onChange={(e) => mapColumn(field.key, e.target.value)}
                      className="flex-1 border border-border rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary bg-surface cursor-pointer"
                    >
                      <option value="">— skip —</option>
                      {csvData.headers.map((h) => (
                        <option key={h} value={h}>{h}</option>
                      ))}
                    </select>
                    {columnMap[field.key] && csvData.rows[0] && (
                      <span className="text-xs text-text-muted truncate max-w-48">
                        e.g.: {csvData.rows[0][columnMap[field.key]] || "—"}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Preview */}
            <div className="bg-surface-alt rounded-lg p-3">
              <h4 className="text-xs font-semibold text-text-muted uppercase tracking-wide mb-2">
                Preview (first 3 rows)
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr>
                      {fields.filter((f) => columnMap[f.key]).map((f) => (
                        <th key={f.key} className="text-left px-2 py-1 text-text-muted font-medium">{f.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {csvData.rows.slice(0, 3).map((row, i) => (
                      <tr key={i} className="border-t border-border">
                        {fields.filter((f) => columnMap[f.key]).map((f) => (
                          <td key={f.key} className="px-2 py-1 truncate max-w-32">
                            {row[columnMap[f.key]] || "—"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Import button */}
            <div className="flex items-center gap-3 pt-2 border-t border-border">
              <button
                onClick={handleImport}
                disabled={importing || !requiredMapped}
                className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium disabled:opacity-50 cursor-pointer"
              >
                <FileText size={14} />
                {importing ? "Importing..." : `Import ${csvData.rows.length} ${importType}`}
              </button>
              {!requiredMapped && (
                <span className="text-xs text-warning flex items-center gap-1">
                  <AlertTriangle size={12} /> Map all required fields to continue
                </span>
              )}
            </div>
          </>
        )}

        {/* Result */}
        {result && (
          <div className={`rounded-lg p-4 ${result.errors.length > 0 ? "bg-warning-light" : "bg-success-light"}`}>
            <div className="flex items-center gap-2 mb-1">
              {result.errors.length > 0 ? (
                <AlertTriangle size={16} className="text-warning" />
              ) : (
                <Check size={16} className="text-success" />
              )}
              <span className="font-medium text-sm">
                Imported {result.imported} {importType}, skipped {result.skipped}
              </span>
            </div>
            {result.errors.length > 0 && (
              <div className="mt-2 space-y-0.5">
                {result.errors.slice(0, 10).map((err, i) => (
                  <p key={i} className="text-xs text-text-muted">{err}</p>
                ))}
                {result.errors.length > 10 && (
                  <p className="text-xs text-text-muted">...and {result.errors.length - 10} more errors</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
