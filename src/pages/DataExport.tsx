import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Download, Check, BookOpen } from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { writeFile, BaseDirectory } from "@tauri-apps/plugin-fs";
import { customerRepo, orderRepo, designRepo, invoiceRepo, threadSpoolRepo, supplyRepo } from "../lib/repositories";
import { toCsv } from "../lib/csvExport";
import { generateAccountingExport, type AccountingExportFormat, type AccountingExportEntity } from "../lib/qbExport";

type EntityType = "customers" | "orders" | "designs" | "invoices" | "thread_stock" | "supplies";

const entityOptions: { value: EntityType; label: string; description: string }[] = [
  { value: "customers", label: "Customers", description: "Name, company, email, phone, address, notes" },
  { value: "orders", label: "Orders", description: "Order number, customer, status, dates, garment details, pricing" },
  { value: "designs", label: "Designs", description: "Name, customer, stitch count, dimensions, status" },
  { value: "invoices", label: "Invoices", description: "Invoice number, customer, status, amounts, dates" },
  { value: "thread_stock", label: "Thread Stock", description: "Brand, color code, color name, pantone, quantity, reorder threshold" },
  { value: "supplies", label: "Supplies", description: "Category, name, brand, quantity, unit, cost, supplier" },
];

async function fetchExportData(entity: EntityType): Promise<{ headers: string[]; rows: Record<string, unknown>[] }> {
  switch (entity) {
    case "customers": {
      const rows = await customerRepo.getAllForExport();
      return { headers: ["name", "company", "email", "phone", "address", "notes", "created_at"], rows };
    }
    case "orders": {
      const rows = await orderRepo.getAllForExport();
      return { headers: ["order_number", "customer_name", "status", "order_date", "due_date", "garment_type", "garment_color", "quantity", "price_per_unit", "total_price", "notes"], rows };
    }
    case "designs": {
      const rows = await designRepo.getAllForExport();
      return { headers: ["name", "customer_name", "stitch_count", "width_inches", "height_inches", "placement", "status", "notes", "created_at"], rows };
    }
    case "invoices": {
      const rows = await invoiceRepo.getAllForExport();
      return { headers: ["invoice_number", "customer_name", "order_number", "status", "subtotal", "tax_rate", "tax_amount", "discount", "total", "issue_date", "due_date", "paid_date", "payment_method", "notes"], rows };
    }
    case "thread_stock": {
      const rows = await threadSpoolRepo.getAllForExport();
      return { headers: ["thread_brand", "color_code", "color_name", "hex_color", "pantone_code", "quantity_on_hand", "minimum_stock", "spool_size", "cost_per_spool", "supplier", "notes"], rows };
    }
    case "supplies": {
      const rows = await supplyRepo.getAllForExport();
      return { headers: ["category", "name", "brand", "sku", "variant", "quantity_on_hand", "minimum_stock", "unit", "cost_per_unit", "supplier", "notes"], rows };
    }
  }
}

export function DataExport() {
  const [selected, setSelected] = useState<EntityType>("customers");
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ headers: string[]; rows: Record<string, unknown>[] } | null>(null);

  async function handlePreview() {
    const data = await fetchExportData(selected);
    setPreview(data);
    setResult(null);
  }

  async function handleExport() {
    setExporting(true);
    setResult(null);
    try {
      const data = await fetchExportData(selected);
      if (data.rows.length === 0) {
        setResult("No data to export");
        setExporting(false);
        return;
      }

      const csv = toCsv(data.headers, data.rows);
      const defaultName = `aimbroidery_${selected}_${new Date().toISOString().slice(0, 10)}.csv`;

      const savePath = await save({
        defaultPath: defaultName,
        filters: [{ name: "CSV Files", extensions: ["csv"] }],
      });

      if (!savePath) {
        setExporting(false);
        return;
      }

      // Write CSV to a temp file in AppData, then copy to chosen path
      const tempName = `_export_temp.csv`;
      const encoder = new TextEncoder();
      await writeFile(tempName, encoder.encode(csv), { baseDir: BaseDirectory.AppData });

      const base = await appDataDir();
      const source = await join(base, tempName);
      await invoke("copy_file_to", { source, destination: savePath });

      setResult(`Exported ${data.rows.length} ${selected} to CSV`);
    } catch (err) {
      setResult(`Export failed: ${err}`);
    }
    setExporting(false);
  }

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <Link to="/settings" className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4">
        <ArrowLeft size={14} /> Back to Settings
      </Link>

      <h1 className="text-2xl font-bold mb-1">Export Data</h1>
      <p className="text-text-muted text-sm mb-6">Export your data to CSV files for backup or use in other tools.</p>

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium mb-2">What to export</label>
          <div className="space-y-2">
            {entityOptions.map((opt) => (
              <label
                key={opt.value}
                className={`flex items-start gap-3 border rounded-lg px-4 py-3 cursor-pointer transition-colors ${
                  selected === opt.value ? "border-primary bg-primary/5" : "border-border hover:bg-surface-alt"
                }`}
              >
                <input
                  type="radio"
                  name="entity"
                  value={opt.value}
                  checked={selected === opt.value}
                  onChange={() => { setSelected(opt.value); setPreview(null); setResult(null); }}
                  className="mt-0.5"
                />
                <div>
                  <div className="text-sm font-medium">{opt.label}</div>
                  <div className="text-xs text-text-muted">{opt.description}</div>
                </div>
              </label>
            ))}
          </div>
        </div>

        <div className="flex gap-3">
          <button
            onClick={handlePreview}
            className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer"
          >
            Preview
          </button>
          <button
            onClick={handleExport}
            disabled={exporting}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium cursor-pointer disabled:opacity-50"
          >
            <Download size={14} />
            {exporting ? "Exporting..." : "Export to CSV"}
          </button>
        </div>

        {result && (
          <p className={`text-sm flex items-center gap-1 ${result.includes("failed") || result.includes("No data") ? "text-danger" : "text-success"}`}>
            {!result.includes("failed") && !result.includes("No data") && <Check size={14} />}
            {result}
          </p>
        )}

        {preview && preview.rows.length > 0 && (
          <div className="border border-border rounded-lg overflow-hidden">
            <div className="text-xs text-text-muted px-3 py-2 bg-surface-alt border-b border-border">
              Preview — {preview.rows.length} row{preview.rows.length !== 1 ? "s" : ""} total (showing first 5)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface-alt/50">
                    {preview.headers.map((h) => (
                      <th key={h} className="text-left px-3 py-1.5 font-medium whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 5).map((row, i) => (
                    <tr key={i} className="border-b border-border last:border-0">
                      {preview.headers.map((h) => (
                        <td key={h} className="px-3 py-1.5 whitespace-nowrap max-w-[200px] truncate">
                          {row[h] == null ? "" : String(row[h])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {preview && preview.rows.length === 0 && (
          <p className="text-sm text-text-muted">No {selected} data found to export.</p>
        )}
      </div>

      {/* Accounting Export Section */}
      <AccountingExportSection />
    </div>
  );
}

// ── Accounting Export (CSV / IIF) ──────────────────────────────────────────

function AccountingExportSection() {
  const [entity, setEntity] = useState<AccountingExportEntity>("invoices");
  const [format, setFormat] = useState<AccountingExportFormat>("csv");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [exporting, setExporting] = useState(false);
  const [acctResult, setAcctResult] = useState<string | null>(null);

  async function handleAccountingExport() {
    setExporting(true);
    setAcctResult(null);
    try {
      const { content, filename } = await generateAccountingExport(
        entity, format,
        startDate || undefined,
        endDate || undefined,
      );

      if (!content.trim()) {
        setAcctResult("No data to export");
        setExporting(false);
        return;
      }

      const ext = format === "iif" ? "iif" : "csv";
      const savePath = await save({
        defaultPath: filename,
        filters: [{ name: format === "iif" ? "IIF Files" : "CSV Files", extensions: [ext] }],
      });

      if (!savePath) {
        setExporting(false);
        return;
      }

      const tempName = `_acct_export_temp.${ext}`;
      const encoder = new TextEncoder();
      await writeFile(tempName, encoder.encode(content), { baseDir: BaseDirectory.AppData });
      const base = await appDataDir();
      const source = await join(base, tempName);
      await invoke("copy_file_to", { source, destination: savePath });

      setAcctResult(`Exported ${entity} to ${format.toUpperCase()}`);
    } catch (err) {
      setAcctResult(`Export failed: ${err}`);
    }
    setExporting(false);
  }

  return (
    <div className="mt-10 pt-8 border-t border-border">
      <h2 className="text-lg font-bold mb-1 flex items-center gap-2">
        <BookOpen size={18} /> Accounting Export
      </h2>
      <p className="text-text-muted text-sm mb-4">
        Export customers or invoices for QuickBooks Desktop, Xero, FreshBooks, or other accounting software.
      </p>

      <div className="space-y-4">
        {/* Entity selector */}
        <div className="flex gap-4">
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="radio" name="acct-entity" checked={entity === "customers"} onChange={() => setEntity("customers")} />
            Customers
          </label>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="radio" name="acct-entity" checked={entity === "invoices"} onChange={() => setEntity("invoices")} />
            Invoices
          </label>
        </div>

        {/* Format selector */}
        <div className="flex gap-4">
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="radio" name="acct-format" checked={format === "csv"} onChange={() => setFormat("csv")} />
            CSV <span className="text-xs text-text-muted">(universal)</span>
          </label>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="radio" name="acct-format" checked={format === "iif"} onChange={() => setFormat("iif")} />
            IIF <span className="text-xs text-text-muted">(QuickBooks Desktop)</span>
          </label>
        </div>

        {/* Date range (invoices only) */}
        {entity === "invoices" && (
          <div className="flex gap-3 items-center">
            <label className="text-sm">
              From
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="ml-2 border border-border rounded px-2 py-1 text-sm"
              />
            </label>
            <label className="text-sm">
              To
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="ml-2 border border-border rounded px-2 py-1 text-sm"
              />
            </label>
            <span className="text-xs text-text-muted">Leave blank for all</span>
          </div>
        )}

        <button
          onClick={handleAccountingExport}
          disabled={exporting}
          className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium cursor-pointer disabled:opacity-50"
        >
          <Download size={14} />
          {exporting ? "Exporting..." : `Export ${format.toUpperCase()}`}
        </button>

        {acctResult && (
          <p className={`text-sm flex items-center gap-1 ${acctResult.includes("failed") || acctResult.includes("No data") ? "text-danger" : "text-success"}`}>
            {!acctResult.includes("failed") && !acctResult.includes("No data") && <Check size={14} />}
            {acctResult}
          </p>
        )}
      </div>
    </div>
  );
}
