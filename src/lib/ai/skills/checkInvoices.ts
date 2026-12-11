import type { SkillDefinition } from "./types";
import { invoiceRepo } from "../../repositories";

const checkInvoices: SkillDefinition = {
  name: "check_invoices",
  description:
    "Check invoice status, outstanding balances, and revenue totals. Use 'all' or 'list' to see all invoices, 'recent' for latest, 'outstanding'/'unpaid' for unpaid, 'summary' for financial overview, or a customer name/invoice number to search.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Optional: 'summary' for overview, 'all'/'list'/'recent' to list invoices, 'outstanding'/'unpaid' for unpaid invoices, customer name, or invoice number/ID",
      },
    },
  },
  requiresDbAccess: true,

  async execute(params) {
    const query = String(params.query ?? "summary").trim().toLowerCase();

    if (query === "summary" || query === "") {
      return await financialSummary();
    }

    if (query === "outstanding" || query === "unpaid" || query === "overdue") {
      return await outstandingInvoices();
    }

    // List all/recent invoices
    if (["all", "list", "recent", "latest", "invoices", "all invoices", "my invoices"].includes(query)) {
      const all = await invoiceRepo.getAll();
      if (all.length === 0) return "No invoices found in the system.";
      const shown = all.slice(0, 15);
      return (
        `Invoices (${all.length} total):\n` +
        shown
          .map(
            (inv: any) =>
              `- ${inv.invoice_number}: ${inv.status} — $${Number(inv.total || 0).toFixed(2)}${inv.customer_name ? ` (${inv.customer_name})` : ""}${inv.due_date ? `, due ${inv.due_date}` : ""}`
          )
          .join("\n") +
        (all.length > 15 ? `\n... and ${all.length - 15} more` : "")
      );
    }

    // Try numeric ID
    const id = parseInt(query, 10);
    if (!isNaN(id) && String(id) === query) {
      const invoice = await invoiceRepo.getById(id);
      if (!invoice) return `No invoice found with ID ${id}.`;
      return formatInvoice(invoice);
    }

    // Search all invoices for matching invoice_number
    const all = await invoiceRepo.getAll();
    const matches = all.filter(
      (inv: any) =>
        (inv.invoice_number ?? "").toLowerCase().includes(query) ||
        (inv.customer_name ?? "").toLowerCase().includes(query)
    );

    if (matches.length === 0) return `No invoices matching "${query}".`;
    if (matches.length === 1) {
      const full = await invoiceRepo.getById(matches[0].id);
      if (full) return formatInvoice(full);
    }

    return (
      `Found ${matches.length} invoice(s) matching "${query}":\n` +
      matches
        .slice(0, 10)
        .map(
          (inv: any) =>
            `- ${inv.invoice_number}: ${inv.status} — $${Number(inv.total).toFixed(2)}${inv.customer_name ? ` (${inv.customer_name})` : ""}`
        )
        .join("\n")
    );
  },
};

async function financialSummary(): Promise<string> {
  const outstanding = await invoiceRepo.outstandingTotal();
  const totalInvoiced = await invoiceRepo.totalInvoicedCents();
  const count = await invoiceRepo.count();

  const lines = [
    "Financial Summary",
    `Total invoices: ${count}`,
    `Total invoiced: $${(totalInvoiced / 100).toFixed(2)}`,
    `Outstanding balance: $${Number(outstanding).toFixed(2)}`,
  ];

  return lines.join("\n");
}

async function outstandingInvoices(): Promise<string> {
  const all = await invoiceRepo.getAll();
  const unpaid = all.filter(
    (inv: any) => inv.status === "sent" || inv.status === "overdue"
  );

  if (unpaid.length === 0) return "No outstanding invoices. All invoices are paid or in draft.";

  const total = unpaid.reduce((sum: number, inv: any) => sum + Number(inv.total || 0), 0);
  const lines = [
    `Outstanding Invoices (${unpaid.length}), total: $${total.toFixed(2)}`,
  ];

  for (const inv of unpaid.slice(0, 15)) {
    lines.push(
      `- ${inv.invoice_number}: $${Number(inv.total).toFixed(2)} — ${inv.status}${inv.customer_name ? ` (${inv.customer_name})` : ""}${inv.due_date ? `, due ${inv.due_date}` : ""}`
    );
  }
  if (unpaid.length > 15) lines.push(`... and ${unpaid.length - 15} more`);

  return lines.join("\n");
}

function formatInvoice(inv: any): string {
  const lines = [`Invoice ${inv.invoice_number || `#${inv.id}`}`];
  lines.push(`Status: ${inv.status}`);
  if (inv.customer_name) lines.push(`Customer: ${inv.customer_name}`);
  lines.push(`Subtotal: $${Number(inv.subtotal || 0).toFixed(2)}`);
  if (inv.tax_rate) lines.push(`Tax rate: ${inv.tax_rate}%`);
  if (inv.discount) lines.push(`Discount: $${Number(inv.discount).toFixed(2)}`);
  lines.push(`Total: $${Number(inv.total || 0).toFixed(2)}`);
  if (inv.issue_date) lines.push(`Issued: ${inv.issue_date}`);
  if (inv.due_date) lines.push(`Due: ${inv.due_date}`);
  if (inv.paid_date) lines.push(`Paid: ${inv.paid_date} (${inv.payment_method || "unknown method"})`);
  if (inv.notes) lines.push(`Notes: ${inv.notes}`);
  return lines.join("\n");
}

export default checkInvoices;
