import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Edit, Trash2, Send, CheckCircle, Printer } from "lucide-react";
import { invoiceRepo, customerRepo, orderRepo, settingsRepo } from "../lib/repositories";
import { invoiceStatusColors as statusColors } from "../lib/statusColors";
import { getDesignThumbnailMap, getImageSrc } from "../lib/images";
import { Thumbnail } from "../components/Thumbnail";
import { StatusConfirm, useStatusConfirm } from "../components/StatusConfirm";
import { StatusHistory } from "../components/StatusHistory";
import { logStatusChange } from "../lib/statusLog";
import { useAppStore } from "../lib/store";
import { useConfirm } from "../components/ConfirmDialog";
import { RoleGate } from "../components/RoleGate";
import { QBSyncBadge } from "../components/QBSyncBadge";
import { syncOneInvoice, isQbConnected } from "../lib/qbSync";


interface Invoice {
  id: number;
  invoice_number: string;
  order_id: number | null;
  order_number: string | null;
  customer_id: number;
  customer_name: string;
  customer_email: string | null;
  customer_address: string | null;
  status: string;
  subtotal: number;
  tax_rate: number;
  tax_amount: number;
  discount: number;
  card_fee_rate: number;
  card_fee_amount: number;
  total: number;
  issue_date: string | null;
  due_date: string | null;
  paid_date: string | null;
  payment_method: string | null;
  notes: string | null;
  created_at: string;
}

interface PaymentTerms {
  payment_window_days: string;
  late_fee_amount: string;
}

interface LineItem {
  id: number;
  description: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

interface BusinessInfo {
  business_name: string;
  business_address: string;
  business_phone: string;
  business_email: string;
}


const paymentMethods = ["cash", "check", "credit_card", "debit_card", "bank_transfer", "venmo", "zelle", "paypal", "other"];

export function InvoiceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const currentUser = useAppStore((s) => s.currentUser);
  const confirm = useConfirm();
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [business, setBusiness] = useState<BusinessInfo>({ business_name: "", business_address: "", business_phone: "", business_email: "" });
  const [paymentTerms, setPaymentTerms] = useState<PaymentTerms>({ payment_window_days: "15", late_fee_amount: "15" });
  const [showPayment, setShowPayment] = useState(false);
  const [lineItemThumbnails, setLineItemThumbnails] = useState<Record<number, string>>({});
  const [businessLogoSrc, setBusinessLogoSrc] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paidDate, setPaidDate] = useState(new Date().toISOString().split("T")[0]);

  useEffect(() => {
    loadInvoice();
    loadBusiness();
    loadPaymentTerms();
  }, [id]);

  async function loadInvoice() {
    const inv = await invoiceRepo.getById(Number(id));
    if (!inv) { setInvoice(null); return; }

    const customer = await customerRepo.getById(inv.customer_id);
    const order = inv.order_id ? await orderRepo.getById(inv.order_id) : undefined;

    setInvoice({
      ...inv,
      order_number: order?.order_number ?? null,
      customer_name: customer?.name ?? "",
      customer_email: customer?.email ?? null,
      customer_address: customer?.address ?? null,
    });

    const items = await invoiceRepo.getLineItems(Number(id));
    setLineItems(items);

    // Load design thumbnails via the linked order
    if (inv.order_id) {
      const orderItems = await orderRepo.getLineItemsWithDetails(inv.order_id);
      const designIds = [...new Set(orderItems.filter((oi) => oi.design_id).map((oi) => oi.design_id!))];
      if (designIds.length > 0) {
        const thumbMap = await getDesignThumbnailMap(designIds);
        // Map by design name so we can match invoice line item descriptions
        const byDescription: Record<number, string> = {};
        for (const item of items) {
          const match = orderItems.find((oi) => oi.design_name && item.description.includes(oi.design_name));
          if (match && match.design_id && thumbMap[match.design_id]) {
            byDescription[item.id] = thumbMap[match.design_id];
          }
        }
        setLineItemThumbnails(byDescription);
      }
    }
  }

  async function loadBusiness() {
    const info = await settingsRepo.getMultiple([
      "business_name", "business_address", "business_phone", "business_email", "business_logo_path",
    ]);
    setBusiness(info as unknown as BusinessInfo);
    if (info.business_logo_path) {
      const src = await getImageSrc(info.business_logo_path);
      setBusinessLogoSrc(src);
    } else {
      setBusinessLogoSrc("");
    }
  }

  async function loadPaymentTerms() {
    const terms = await settingsRepo.getMultiple(["payment_window_days", "late_fee_amount"]);
    setPaymentTerms({
      payment_window_days: terms.payment_window_days || "15",
      late_fee_amount: terms.late_fee_amount || "15",
    });
  }

  const [historyKey, setHistoryKey] = useState(0);

  async function updateStatus(newStatus: string) {
    if (!invoice || invoice.status === newStatus) return;
    await logStatusChange("invoice", Number(id), invoice.status, newStatus, currentUser?.id);
    await invoiceRepo.updateStatus(Number(id), newStatus);
    setHistoryKey((k) => k + 1);
    loadInvoice();
  }

  const statusConfirm = useStatusConfirm(updateStatus);

  async function markSent() {
    if (!invoice) return;
    const today = new Date().toISOString().split("T")[0];
    await logStatusChange("invoice", Number(id), invoice.status, "sent", currentUser?.id);
    await invoiceRepo.markSent(Number(id), today);
    setHistoryKey((k) => k + 1);
    loadInvoice();
  }

  async function recordPayment() {
    if (!invoice) return;
    await logStatusChange("invoice", Number(id), invoice.status, "paid", currentUser?.id);
    await invoiceRepo.recordPayment(Number(id), paidDate, paymentMethod || null);
    setShowPayment(false);
    setHistoryKey((k) => k + 1);
    loadInvoice();

    // Fire-and-forget: auto-sync paid invoice to QuickBooks if connected
    isQbConnected().then((ok) => {
      if (ok) syncOneInvoice(Number(id)).catch(() => {});
    });
  }

  async function handleDelete() {
    if (!(await confirm({ title: "Delete invoice?", message: "It will be moved to Trash and can be recovered later.", confirmLabel: "Delete", variant: "danger" }))) return;
    await invoiceRepo.deleteLineItemsByInvoiceId(Number(id));
    await invoiceRepo.remove(Number(id));
    navigate("/invoices", { replace: true });
  }

  function handlePrint() {
    window.print();
  }

  if (!invoice) {
    return <div className="p-6"><p className="text-text-muted">Loading...</p></div>;
  }

  return (
    <div className="p-6 max-w-4xl mx-auto">
      {/* Navigation — hidden in print */}
      <div className="print:hidden">
        <button onClick={() => navigate("/invoices")} className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4 cursor-pointer">
          <ArrowLeft size={16} /> All Invoices
        </button>

        <div className="flex items-start justify-between mb-6">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold">{invoice.invoice_number}</h1>
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[invoice.status] || ""}`}>
                {invoice.status}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <Link to={`/customers/${invoice.customer_id}`} className="text-text-muted hover:text-primary text-sm">
                {invoice.customer_name}
              </Link>
              <QBSyncBadge entityType="invoice" entityId={invoice.id} />
            </div>
            {invoice.order_id && (
              <span className="text-sm text-text-muted">
                {" "}— Order{" "}
                <Link to={`/orders/${invoice.order_id}`} className="text-primary hover:text-primary-hover">
                  {invoice.order_number}
                </Link>
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={handlePrint}
              className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg hover:bg-surface-alt text-sm cursor-pointer">
              <Printer size={14} /> Print
            </button>
            {invoice.status === "draft" && (
              <button onClick={markSent}
                className="flex items-center gap-2 bg-blue-600 text-white px-3 py-1.5 rounded-lg hover:bg-blue-700 text-sm cursor-pointer">
                <Send size={14} /> Mark Sent
              </button>
            )}
            {(invoice.status === "sent" || invoice.status === "overdue") && (
              <button onClick={() => setShowPayment(true)}
                className="flex items-center gap-2 bg-green-600 text-white px-3 py-1.5 rounded-lg hover:bg-green-700 text-sm cursor-pointer">
                <CheckCircle size={14} /> Record Payment
              </button>
            )}
            <button onClick={() => navigate(`/invoices/${id}/edit`)}
              className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg hover:bg-surface-alt text-sm cursor-pointer">
              <Edit size={14} /> Edit
            </button>
            <RoleGate action="edit_invoices">
              <button onClick={handleDelete}
                className="flex items-center gap-2 border border-danger/30 text-danger px-3 py-1.5 rounded-lg hover:bg-danger-light text-sm cursor-pointer">
                <Trash2 size={14} /> Delete
              </button>
            </RoleGate>
          </div>
        </div>

        {/* Payment modal */}
        {showPayment && (
          <div className="bg-success-light border border-success/20 rounded-lg p-4 mb-6">
            <h3 className="font-medium mb-3">Record Payment</h3>
            <div className="grid grid-cols-2 gap-4 mb-3">
              <div>
                <label className="block text-sm font-medium mb-1">Payment Date</label>
                <input type="date" value={paidDate} onChange={(e) => setPaidDate(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Payment Method</label>
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
                  <option value="">Select method...</option>
                  {paymentMethods.map((m) => (
                    <option key={m} value={m}>{m.replace("_", " ")}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={recordPayment}
                className="bg-green-600 text-white px-4 py-1.5 rounded-lg hover:bg-green-700 text-sm cursor-pointer">
                Confirm Payment of ${invoice.total.toFixed(2)}
              </button>
              <button onClick={() => setShowPayment(false)}
                className="border border-border px-4 py-1.5 rounded-lg hover:bg-surface-alt text-sm cursor-pointer">
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Status bar */}
        <div className="bg-surface rounded-lg border border-border p-4 mb-6">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-sm font-medium">Status:</span>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[invoice.status] || ""}`}>
              {invoice.status}
            </span>
            {invoice.paid_date && (
              <span className="text-xs text-text-muted">Paid on {invoice.paid_date}{invoice.payment_method ? ` via ${invoice.payment_method.replace("_", " ")}` : ""}</span>
            )}
          </div>
          {statusConfirm.pending ? (
            <StatusConfirm
              newStatus={statusConfirm.pending}
              badgeClass={statusColors[statusConfirm.pending]}
              onConfirm={statusConfirm.confirm}
              onCancel={statusConfirm.cancel}
            />
          ) : (
            <div className="flex gap-2 flex-wrap">
              {["draft", "sent", "paid", "overdue", "cancelled"].map((s) => (
                <button key={s} onClick={() => statusConfirm.requestChange(s)}
                  disabled={invoice.status === s}
                  className={`text-xs px-3 py-1 rounded-lg border transition-colors cursor-pointer ${
                    invoice.status === s ? "bg-primary text-white border-primary" : "border-border hover:bg-surface-alt"
                  }`}>
                  {s}
                </button>
              ))}
            </div>
          )}
          <StatusHistory entityType="invoice" entityId={Number(id)} statusColors={statusColors} refreshKey={historyKey} />
        </div>
      </div>

      {/* Printable invoice body */}
      <div className="bg-surface rounded-lg border border-border p-8 print:border-none print:shadow-none print:p-0">
        {/* Header */}
        <div className="flex justify-between mb-8">
          <div>
            {businessLogoSrc && (
              <img src={businessLogoSrc} alt="" className="max-h-[60px] max-w-[200px] object-contain mb-2" />
            )}
            <h2 className="text-xl font-bold">{business.business_name || "Your Business"}</h2>
            {business.business_address && <p className="text-sm text-text-muted whitespace-pre-line">{business.business_address}</p>}
            {business.business_phone && <p className="text-sm text-text-muted">{business.business_phone}</p>}
            {business.business_email && <p className="text-sm text-text-muted">{business.business_email}</p>}
          </div>
          <div className="text-right">
            <h2 className="text-2xl font-bold text-text-muted uppercase">Invoice</h2>
            <p className="text-sm font-medium">{invoice.invoice_number}</p>
            {invoice.issue_date && <p className="text-sm text-text-muted">Issued: {invoice.issue_date}</p>}
            {invoice.due_date && <p className="text-sm text-text-muted">Due: {invoice.due_date}</p>}
          </div>
        </div>

        {/* Bill To */}
        <div className="mb-6">
          <h3 className="text-xs font-semibold text-text-muted uppercase tracking-wide mb-1">Bill To</h3>
          <p className="font-medium">{invoice.customer_name}</p>
          {invoice.customer_email && <p className="text-sm text-text-muted">{invoice.customer_email}</p>}
          {invoice.customer_address && <p className="text-sm text-text-muted whitespace-pre-line">{invoice.customer_address}</p>}
        </div>

        {invoice.order_number && (
          <p className="text-sm text-text-muted mb-4">Reference: Order {invoice.order_number}</p>
        )}

        {/* Line items table */}
        <table className="w-full mb-6">
          <thead>
            <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
              <th className="py-2 w-10"></th>
              <th className="py-2">Description</th>
              <th className="py-2 text-center w-20">Qty</th>
              <th className="py-2 text-right w-28">Unit Price</th>
              <th className="py-2 text-right w-28">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lineItems.map((li) => (
              <tr key={li.id} className="border-b border-border">
                <td className="py-2.5">
                  {lineItemThumbnails[li.id] ? (
                    <Thumbnail src={lineItemThumbnails[li.id]} size={28} />
                  ) : null}
                </td>
                <td className="py-2.5 text-sm">{li.description}</td>
                <td className="py-2.5 text-sm text-center">{li.quantity}</td>
                <td className="py-2.5 text-sm text-right">${li.unit_price.toFixed(2)}</td>
                <td className="py-2.5 text-sm text-right font-medium">${li.amount.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Totals */}
        <div className="flex justify-end">
          <div className="w-64 space-y-1.5">
            <div className="flex justify-between text-sm">
              <span className="text-text-muted">Subtotal</span>
              <span>${invoice.subtotal.toFixed(2)}</span>
            </div>
            {invoice.discount > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-text-muted">Discount</span>
                <span className="text-danger">-${invoice.discount.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span className="text-text-muted">Tax ({(invoice.tax_rate * 100).toFixed(1)}%)</span>
              <span>${invoice.tax_amount.toFixed(2)}</span>
            </div>
            {invoice.card_fee_amount > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-text-muted">Card Processing Fee ({(invoice.card_fee_rate * 100).toFixed(1)}%)</span>
                <span>${invoice.card_fee_amount.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between text-lg font-bold pt-2 border-t border-border">
              <span>Total</span>
              <span>${invoice.total.toFixed(2)}</span>
            </div>
            {invoice.status === "paid" && (
              <div className="flex justify-between text-sm text-success font-medium pt-1">
                <span>Paid</span>
                <span>${invoice.total.toFixed(2)}</span>
              </div>
            )}
            {(invoice.status === "sent" || invoice.status === "overdue") && (
              <div className="flex justify-between text-sm text-warning font-medium pt-1">
                <span>Balance Due</span>
                <span>${invoice.total.toFixed(2)}</span>
              </div>
            )}
          </div>
        </div>

        {/* Notes */}
        {invoice.notes && (
          <div className="mt-8 pt-4 border-t border-border">
            <h3 className="text-xs font-semibold text-text-muted uppercase tracking-wide mb-1">Notes</h3>
            <p className="text-sm whitespace-pre-line">{invoice.notes}</p>
          </div>
        )}

        {/* Payment Terms */}
        <div className="mt-6 pt-4 border-t border-border">
          <p className="text-xs text-text-muted">
            Payment due within {paymentTerms.payment_window_days} days of invoice date.
            {Number(paymentTerms.late_fee_amount) > 0 && (
              <> A late fee of ${Number(paymentTerms.late_fee_amount).toFixed(2)}/month applies to overdue balances.</>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
