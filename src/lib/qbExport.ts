/**
 * CSV and IIF export generators for QuickBooks Desktop and other accounting software.
 *
 * CSV: Universal format importable by QBO, QB Desktop, Xero, FreshBooks, Wave.
 * IIF: Tab-delimited format native to QuickBooks Desktop (not supported by QBO).
 */

import { customerRepo, invoiceRepo } from "./repositories";

// ── Types ──────────────────────────────────────────────────────────────────

interface ExportCustomer {
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
}

interface ExportInvoice {
  invoice_number: string;
  customer_name: string;
  status: string;
  subtotal: number;
  tax_rate: number;
  tax_amount: number;
  discount: number;
  total: number;
  issue_date: string | null;
  due_date: string | null;
  paid_date: string | null;
  payment_method: string | null;
  line_items: Array<{
    description: string;
    quantity: number;
    unit_price: number;
    amount: number;
  }>;
}

export type AccountingExportFormat = "csv" | "iif";
export type AccountingExportEntity = "customers" | "invoices";

// ── CSV Helpers ────────────────────────────────────────────────────────────

function escapeCsv(value: unknown): string {
  if (value == null) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(values: unknown[]): string {
  return values.map(escapeCsv).join(",");
}

// ── Customer Export ────────────────────────────────────────────────────────

async function loadCustomers(): Promise<ExportCustomer[]> {
  const rows = await customerRepo.getAll();
  return rows.map((c) => ({
    name: c.name,
    company: c.company,
    email: c.email,
    phone: c.phone,
    address: c.address,
  }));
}

export function customersToCsv(customers: ExportCustomer[]): string {
  const header = csvRow(["Name", "Company", "Email", "Phone", "Address"]);
  const rows = customers.map((c) =>
    csvRow([c.name, c.company, c.email, c.phone, c.address])
  );
  return [header, ...rows].join("\n");
}

export function customersToIif(customers: ExportCustomer[]): string {
  const lines: string[] = [];
  // IIF header for Customer list
  lines.push("!CUST\tNAME\tCOMPANY\tEMAIL\tPHONE1\tADDR1");
  for (const c of customers) {
    lines.push(
      `CUST\t${c.name || ""}\t${c.company || ""}\t${c.email || ""}\t${c.phone || ""}\t${(c.address || "").replace(/\n/g, ", ")}`
    );
  }
  return lines.join("\n");
}

// ── Invoice Export ─────────────────────────────────────────────────────────

async function loadInvoices(startDate?: string, endDate?: string): Promise<ExportInvoice[]> {
  const invoiceList = await invoiceRepo.getAll();

  // Filter by date range if provided (list items have issue_date and created_at)
  const filtered = invoiceList.filter((inv) => {
    const date = inv.issue_date || inv.created_at;
    if (startDate && date < startDate) return false;
    if (endDate && date > endDate) return false;
    return true;
  });

  const results: ExportInvoice[] = [];
  for (const listItem of filtered) {
    // Fetch full invoice record for fields not on InvoiceListItem
    const inv = await invoiceRepo.getById(listItem.id);
    if (!inv) continue;
    const lineItems = await invoiceRepo.getLineItems(inv.id);
    const customer = await customerRepo.getById(inv.customer_id);
    results.push({
      invoice_number: inv.invoice_number,
      customer_name: customer?.name || "Unknown",
      status: inv.status,
      subtotal: inv.subtotal,
      tax_rate: inv.tax_rate,
      tax_amount: inv.tax_amount,
      discount: inv.discount || 0,
      total: inv.total,
      issue_date: inv.issue_date,
      due_date: inv.due_date,
      paid_date: inv.paid_date,
      payment_method: inv.payment_method,
      line_items: lineItems.map((li: { description: string; quantity: number; unit_price: number; amount: number }) => ({
        description: li.description,
        quantity: li.quantity,
        unit_price: li.unit_price,
        amount: li.amount,
      })),
    });
  }
  return results;
}

export function invoicesToCsv(invoices: ExportInvoice[]): string {
  const header = csvRow([
    "InvoiceNumber", "CustomerName", "Date", "DueDate", "Status",
    "ItemDescription", "Qty", "Rate", "Amount", "Tax", "Total",
  ]);
  const rows: string[] = [];

  for (const inv of invoices) {
    if (inv.line_items.length === 0) {
      // Single row for invoices with no line items
      rows.push(csvRow([
        inv.invoice_number, inv.customer_name, inv.issue_date, inv.due_date, inv.status,
        "Services", 1, inv.subtotal, inv.subtotal, inv.tax_amount, inv.total,
      ]));
    } else {
      // One row per line item — first row gets invoice-level totals
      for (let i = 0; i < inv.line_items.length; i++) {
        const li = inv.line_items[i];
        rows.push(csvRow([
          i === 0 ? inv.invoice_number : "",
          i === 0 ? inv.customer_name : "",
          i === 0 ? inv.issue_date : "",
          i === 0 ? inv.due_date : "",
          i === 0 ? inv.status : "",
          li.description, li.quantity, li.unit_price, li.amount,
          i === 0 ? inv.tax_amount : "",
          i === 0 ? inv.total : "",
        ]));
      }
    }
  }

  return [header, ...rows].join("\n");
}

export function invoicesToIif(invoices: ExportInvoice[]): string {
  const lines: string[] = [];
  // IIF header for invoices
  lines.push("!TRNS\tTRNSTYPE\tDATE\tACCNT\tNAME\tDOCNUM\tAMOUNT\tMEMO");
  lines.push("!SPL\tTRNSTYPE\tDATE\tACCNT\tNAME\tAMOUNT\tMEMO");
  lines.push("!ENDTRNS");

  for (const inv of invoices) {
    const date = inv.issue_date || "";
    // Transaction header — debit to Accounts Receivable
    lines.push(
      `TRNS\tINVOICE\t${date}\tAccounts Receivable\t${inv.customer_name}\t${inv.invoice_number}\t${inv.total}\t`
    );

    if (inv.line_items.length === 0) {
      // Single split line to income account
      lines.push(
        `SPL\tINVOICE\t${date}\tSales\t${inv.customer_name}\t${-inv.subtotal}\tEmbroidery services`
      );
    } else {
      for (const li of inv.line_items) {
        lines.push(
          `SPL\tINVOICE\t${date}\tSales\t${inv.customer_name}\t${-li.amount}\t${li.description}`
        );
      }
    }

    // Tax split if any
    if (inv.tax_amount > 0) {
      lines.push(
        `SPL\tINVOICE\t${date}\tSales Tax Payable\t\t${-inv.tax_amount}\tSales tax`
      );
    }

    // Discount split if any
    if (inv.discount > 0) {
      lines.push(
        `SPL\tINVOICE\t${date}\tDiscounts Given\t${inv.customer_name}\t${inv.discount}\tDiscount`
      );
    }

    lines.push("ENDTRNS");
  }

  return lines.join("\n");
}

// ── Public Export Functions ─────────────────────────────────────────────────

export async function generateAccountingExport(
  entity: AccountingExportEntity,
  format: AccountingExportFormat,
  startDate?: string,
  endDate?: string,
): Promise<{ content: string; filename: string; mimeType: string }> {
  const dateStr = new Date().toISOString().slice(0, 10);
  const ext = format === "iif" ? "iif" : "csv";
  const mimeType = format === "iif" ? "text/plain" : "text/csv";

  if (entity === "customers") {
    const customers = await loadCustomers();
    const content = format === "csv" ? customersToCsv(customers) : customersToIif(customers);
    return { content, filename: `customers-${dateStr}.${ext}`, mimeType };
  } else {
    const invoices = await loadInvoices(startDate, endDate);
    const content = format === "csv" ? invoicesToCsv(invoices) : invoicesToIif(invoices);
    return { content, filename: `invoices-${dateStr}.${ext}`, mimeType };
  }
}
