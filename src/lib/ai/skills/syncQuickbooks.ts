import type { SkillDefinition } from "./types";
import { customerRepo, invoiceRepo } from "../../repositories";
import { syncOneCustomer, syncOneInvoice, isQbConnected, getQbConnectionStatus } from "../../qbSync";


const syncQuickbooks: SkillDefinition = {
  name: "sync_quickbooks",
  description:
    "Sync customers or invoices to QuickBooks Online. Can sync a single entity by ID or all unsynced entities. Also checks QB connection status.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description: "What to do: 'status' to check connection, 'sync_customer' for one customer, 'sync_invoice' for one invoice, 'sync_all_customers' or 'sync_all_invoices' for bulk sync",
        enum: ["status", "sync_customer", "sync_invoice", "sync_all_customers", "sync_all_invoices"],
      },
      id: {
        type: "string",
        description: "Entity ID (required for sync_customer and sync_invoice)",
      },
    },
    required: ["action"],
  },
  requiresDbAccess: true,

  async execute(params) {

    const action = String(params.action);
    const id = params.id ? Number(params.id) : undefined;

    switch (action) {
      case "status": {
        const status = await getQbConnectionStatus();
        if (!status.connected) {
          return "QuickBooks is not connected. The shop owner needs to connect via Settings → QuickBooks.";
        }
        const parts = [
          `QuickBooks is connected to **${status.companyName || "Unknown Company"}** (Realm: ${status.realmId}).`,
          `Status: ${status.status}`,
        ];
        if (status.lastSyncAt) parts.push(`Last sync: ${new Date(status.lastSyncAt).toLocaleString()}`);
        if (status.errorMessage) parts.push(`Last error: ${status.errorMessage}`);
        return parts.join("\n");
      }

      case "sync_customer": {
        if (!id) return "Please provide the customer ID to sync.";
        if (!(await isQbConnected())) return "QuickBooks is not connected. Connect via Settings → QuickBooks first.";
        try {
          const qbId = await syncOneCustomer(id);
          return `Customer #${id} synced to QuickBooks (QB ID: ${qbId}).`;
        } catch (err) {
          return `Failed to sync customer #${id}: ${err instanceof Error ? err.message : String(err)}`;
        }
      }

      case "sync_invoice": {
        if (!id) return "Please provide the invoice ID to sync.";
        if (!(await isQbConnected())) return "QuickBooks is not connected. Connect via Settings → QuickBooks first.";
        try {
          const qbId = await syncOneInvoice(id);
          return `Invoice #${id} synced to QuickBooks (QB ID: ${qbId}).`;
        } catch (err) {
          return `Failed to sync invoice #${id}: ${err instanceof Error ? err.message : String(err)}`;
        }
      }

      case "sync_all_customers": {
        if (!(await isQbConnected())) return "QuickBooks is not connected.";
        const customers = await customerRepo.getAll();
        let synced = 0;
        let failed = 0;
        const errors: string[] = [];

        for (const c of customers) {
          const qbState = await customerRepo.getQbSyncStatus(c.id);
          if (qbState?.qb_sync_status === "synced") { synced++; continue; }
          try {
            await syncOneCustomer(c.id);
            synced++;
          } catch (err) {
            failed++;
            errors.push(`${c.name}: ${err instanceof Error ? err.message : "unknown error"}`);
          }
        }

        const result = [`Synced ${synced} customer(s), ${failed} failed out of ${customers.length} total.`];
        if (errors.length > 0) result.push("\nErrors:\n" + errors.slice(0, 5).map(e => `- ${e}`).join("\n"));
        if (errors.length > 5) result.push(`... and ${errors.length - 5} more errors`);
        return result.join("");
      }

      case "sync_all_invoices": {
        if (!(await isQbConnected())) return "QuickBooks is not connected.";
        const invoices = await invoiceRepo.getAll();
        let synced = 0;
        let failed = 0;
        const errors: string[] = [];

        for (const inv of invoices) {
          const qbState = await invoiceRepo.getQbSyncStatus(inv.id);
          if (qbState?.qb_sync_status === "synced") { synced++; continue; }
          try {
            await syncOneInvoice(inv.id);
            synced++;
          } catch (err) {
            failed++;
            errors.push(`${inv.invoice_number}: ${err instanceof Error ? err.message : "unknown error"}`);
          }
        }

        const result = [`Synced ${synced} invoice(s), ${failed} failed out of ${invoices.length} total.`];
        if (errors.length > 0) result.push("\nErrors:\n" + errors.slice(0, 5).map(e => `- ${e}`).join("\n"));
        if (errors.length > 5) result.push(`... and ${errors.length - 5} more errors`);
        return result.join("");
      }

      default:
        return `Unknown action: ${action}. Use one of: status, sync_customer, sync_invoice, sync_all_customers, sync_all_invoices.`;
    }
  },
};

export default syncQuickbooks;
