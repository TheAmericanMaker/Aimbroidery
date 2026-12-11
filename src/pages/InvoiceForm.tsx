import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Save, Plus, Trash2 } from "lucide-react";
import { invoiceRepo, customerRepo, orderRepo, settingsRepo, designRepo } from "../lib/repositories";
import { getDesignThumbnailMap } from "../lib/images";
import { Thumbnail } from "../components/Thumbnail";

import { useToast } from "../components/Toast";

interface CustomerOption {
  id: number;
  name: string;
  company: string | null;
}

interface OrderOption {
  id: number;
  order_number: string;
  customer_id: number;
  customer_name: string;
  total_price: number | null;
}

interface LineItem {
  id?: number;
  description: string;
  quantity: string;
  unit_price: string;
  amount: number;
}


export function InvoiceForm() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [saving, setSaving] = useState(false);

  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [orders, setOrders] = useState<OrderOption[]>([]);

  const [form, setForm] = useState({
    invoice_number: "",
    customer_id: "",
    order_id: "",
    status: "draft",
    tax_rate: "6",
    discount: "0",
    card_fee_rate: "0",
    issue_date: "",
    due_date: "",
    payment_method: "",
    notes: "",
  });

  const [lineItems, setLineItems] = useState<LineItem[]>([
    { description: "", quantity: "1", unit_price: "", amount: 0 },
  ]);
  const [lineItemThumbnails, setLineItemThumbnails] = useState<Record<string, string>>({});

  useEffect(() => {
    init();
  }, [id]);

  async function init() {
    const custs = await customerRepo.getOptions();
    setCustomers(custs);

    const ords = await orderRepo.getForInvoiceDropdown();
    setOrders(ords);

    // Load default tax rate and card fee rate
    const settingsMap = await settingsRepo.getMultiple(["default_tax_rate", "card_processing_fee_rate"]);
    // Settings stores decimal (e.g. 0.06); convert to percentage for UI (e.g. 6)
    const defaultTaxDecimal = parseFloat(settingsMap["default_tax_rate"] || "0.06");
    const defaultTax = (defaultTaxDecimal * 100).toString();
    const defaultCardFeeDecimal = parseFloat(settingsMap["card_processing_fee_rate"] || "0");
    const defaultCardFee = (defaultCardFeeDecimal * 100).toString();

    if (isNew) {
      await generateInvoiceNumber();
      setForm((f) => ({ ...f, tax_rate: defaultTax, card_fee_rate: defaultCardFee }));

      // Auto-populate from order if passed via query param
      const orderId = searchParams.get("order");
      if (orderId) {
        const order = ords.find((o) => o.id === Number(orderId));
        if (order) {
          setForm((f) => ({
            ...f,
            order_id: orderId,
            customer_id: order.customer_id.toString(),
            tax_rate: defaultTax,
            card_fee_rate: defaultCardFee,
          }));
          await populateFromOrder(Number(orderId));
        }
      }

      const customerId = searchParams.get("customer");
      if (customerId) {
        setForm((f) => ({ ...f, customer_id: customerId }));
      }
    } else {
      await loadInvoice(defaultTax);
    }
  }

  async function generateInvoiceNumber() {
    const pfx = await settingsRepo.get("invoice_number_prefix") || "INV-";
    const count = await invoiceRepo.count();
    const num = count + 1;
    setForm((f) => ({ ...f, invoice_number: `${pfx}${String(num).padStart(4, "0")}` }));
  }

  async function loadInvoice(defaultTax: string) {
    const row = await invoiceRepo.getById(Number(id));
    if (!row) return;
    setForm({
      invoice_number: row.invoice_number,
      customer_id: row.customer_id.toString(),
      order_id: row.order_id?.toString() || "",
      status: row.status,
      tax_rate: row.tax_rate != null ? (row.tax_rate * 100).toString() : defaultTax,
      discount: row.discount?.toString() || "0",
      card_fee_rate: row.card_fee_rate != null ? (row.card_fee_rate * 100).toString() : "0",
      issue_date: row.issue_date || "",
      due_date: row.due_date || "",
      payment_method: row.payment_method || "",
      notes: row.notes || "",
    });

    const items = await invoiceRepo.getLineItems(Number(id));
    if (items.length > 0) {
      setLineItems(
        items.map((li: any) => ({
          id: li.id,
          description: li.description,
          quantity: li.quantity.toString(),
          unit_price: li.unit_price.toString(),
          amount: li.amount,
        }))
      );
    }
  }

  async function populateFromOrder(orderId: number) {
    // Query order-level details (pricing, garment info)
    const order = await orderRepo.getById(orderId);

    // Query per-design line items
    const designItems = await orderRepo.getLineItemsWithDetails(orderId);

    const newLineItems: LineItem[] = [];
    const hasOrderPricing = order && order.price_per_unit != null && order.price_per_unit > 0;

    // Build order-level line item from garment/pricing info
    if (order && (hasOrderPricing || order.garment_type)) {
      const descParts = [
        order.garment_brand_style,
        order.garment_type,
        order.garment_color ? `(${order.garment_color})` : null,
      ].filter(Boolean);
      const desc = descParts.length > 0
        ? `${descParts.join(" ")} — Embroidery`
        : "Embroidery services";
      const qty = (order.quantity || 1).toString();
      const price = order.price_per_unit?.toString() || "";
      newLineItems.push({
        description: desc,
        quantity: qty,
        unit_price: price,
        amount: (order.quantity || 1) * (order.price_per_unit || 0),
      });
    }

    // Add design line items
    if (designItems.length > 0) {
      for (const li of designItems) {
        const desc = [li.design_name || "Embroidery", li.placement].filter(Boolean).join(" — ");
        if (hasOrderPricing) {
          // Order-level price is the billable line; design items are descriptive detail
          newLineItems.push({
            description: desc,
            quantity: li.quantity?.toString() || "1",
            unit_price: "0",
            amount: 0,
          });
        } else {
          // No order-level pricing — use design line item pricing
          const price = li.unit_price?.toString() || "";
          newLineItems.push({
            description: desc,
            quantity: li.quantity?.toString() || "1",
            unit_price: price,
            amount: (li.quantity || 1) * (li.unit_price || 0),
          });
        }
      }
    }

    if (newLineItems.length > 0) {
      setLineItems(newLineItems);

      // Load design thumbnails for line items
      const designNames = designItems.filter((di) => di.design_name).map((di) => di.design_name!);
      if (designNames.length > 0) {
        const allDesigns = await designRepo.getOptions();
        const designRows = allDesigns.filter((d) => designNames.includes(d.name));
        const designIds = designRows.map((d) => d.id);
        if (designIds.length > 0) {
          const thumbMap = await getDesignThumbnailMap(designIds);
          const byDesc: Record<string, string> = {};
          for (const li of newLineItems) {
            const match = designRows.find((d) => li.description.includes(d.name));
            if (match && thumbMap[match.id]) {
              byDesc[li.description] = thumbMap[match.id];
            }
          }
          setLineItemThumbnails(byDesc);
        }
      }
    }
  }

  async function onOrderSelected(orderId: string) {
    setForm((f) => ({ ...f, order_id: orderId }));
    if (!orderId) return;
    const order = orders.find((o) => o.id === Number(orderId));
    if (order) {
      setForm((f) => ({ ...f, customer_id: order.customer_id.toString() }));
      await populateFromOrder(Number(orderId));
    }
  }

  function updateLineItem(index: number, field: keyof LineItem, value: string) {
    setLineItems((prev) => {
      const updated = [...prev];
      const item = { ...updated[index], [field]: value };
      item.amount = (parseFloat(item.quantity) || 0) * (parseFloat(item.unit_price) || 0);
      updated[index] = item;
      return updated;
    });
  }

  function addLineItem() {
    setLineItems((prev) => [...prev, { description: "", quantity: "1", unit_price: "", amount: 0 }]);
  }

  function removeLineItem(index: number) {
    setLineItems((prev) => prev.filter((_, i) => i !== index));
  }

  const subtotal = lineItems.reduce((s, li) => s + li.amount, 0);
  // form.tax_rate is a percentage (e.g. 6 for 6%); convert to decimal for calculations
  const taxRate = (parseFloat(form.tax_rate) || 0) / 100;
  const discount = parseFloat(form.discount) || 0;
  // form.card_fee_rate is a percentage (e.g. 3 for 3%); convert to decimal for calculations
  const cardFeeRate = (parseFloat(form.card_fee_rate) || 0) / 100;
  const taxAmount = (subtotal - discount) * taxRate;
  const preCardTotal = subtotal - discount + taxAmount;
  const cardFeeAmount = preCardTotal * cardFeeRate;
  const total = preCardTotal + cardFeeAmount;

  async function handleSave() {
    if (!form.customer_id) { addToast("warning", "Please select a customer."); return; }
    if (!form.invoice_number.trim()) { addToast("warning", "Invoice number is required."); return; }
    setSaving(true);

    try {
      if (isNew) {
        const result = await invoiceRepo.create({
          invoice_number: form.invoice_number,
          order_id: form.order_id ? Number(form.order_id) : null,
          customer_id: Number(form.customer_id),
          status: form.status,
          subtotal,
          tax_rate: taxRate,
          tax_amount: taxAmount,
          discount,
          card_fee_rate: cardFeeRate,
          card_fee_amount: cardFeeAmount,
          total,
          issue_date: form.issue_date || null,
          due_date: form.due_date || null,
          paid_date: null,
          payment_method: form.payment_method || null,
          notes: form.notes || null,
        });
        const invoiceId = result.lastInsertId;

        for (const li of lineItems) {
          if (!li.description.trim()) continue;
          await invoiceRepo.createLineItem(invoiceId, {
            description: li.description,
            quantity: parseInt(li.quantity) || 1,
            unit_price: parseFloat(li.unit_price) || 0,
            amount: li.amount,
          });
        }

        navigate(`/invoices/${invoiceId}`, { replace: true });
      } else {
        await invoiceRepo.update(Number(id), {
          invoice_number: form.invoice_number,
          order_id: form.order_id ? Number(form.order_id) : null,
          customer_id: Number(form.customer_id),
          status: form.status,
          subtotal,
          tax_rate: taxRate,
          tax_amount: taxAmount,
          discount,
          card_fee_rate: cardFeeRate,
          card_fee_amount: cardFeeAmount,
          total,
          issue_date: form.issue_date || null,
          due_date: form.due_date || null,
          paid_date: null,
          payment_method: form.payment_method || null,
          notes: form.notes || null,
        });

        // Replace line items
        await invoiceRepo.deleteLineItemsByInvoiceId(Number(id));
        for (const li of lineItems) {
          if (!li.description.trim()) continue;
          await invoiceRepo.createLineItem(Number(id), {
            description: li.description,
            quantity: parseInt(li.quantity) || 1,
            unit_price: parseFloat(li.unit_price) || 0,
            amount: li.amount,
          });
        }

        navigate(`/invoices/${id}`, { replace: true });
      }
    } finally {
      setSaving(false);
    }
  }

  function set(field: string) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      setForm((f) => ({ ...f, [field]: e.target.value }));
    };
  }

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <button onClick={() => navigate(-1)} className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4 cursor-pointer">
        <ArrowLeft size={16} /> Back
      </button>

      <h1 className="text-2xl font-bold mb-6">{isNew ? "New Invoice" : "Edit Invoice"}</h1>


      <div className="bg-surface rounded-lg border border-border p-6 space-y-4">
        {/* Header fields */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Invoice Number *</label>
            <input type="text" value={form.invoice_number} onChange={set("invoice_number")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Status</label>
            <select value={form.status} onChange={set("status")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
              <option value="draft">Draft</option>
              <option value="sent">Sent</option>
              <option value="paid">Paid</option>
              <option value="overdue">Overdue</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">From Order</label>
            <select value={form.order_id} onChange={(e) => onOrderSelected(e.target.value)}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
              <option value="">No linked order</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Customer *</label>
            <select value={form.customer_id} onChange={set("customer_id")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer">
              <option value="">Select a customer...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.company ? ` (${c.company})` : ""}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Issue Date</label>
            <input type="date" value={form.issue_date} onChange={set("issue_date")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Due Date</label>
            <input type="date" value={form.due_date} onChange={set("due_date")}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
          </div>
        </div>

        {/* Line Items */}
        <hr className="border-border" />
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">Line Items</h3>
          <button onClick={addLineItem}
            className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer">
            <Plus size={12} /> Add Line
          </button>
        </div>

        <div className="space-y-2">
          <div className="grid grid-cols-12 gap-2 text-xs text-text-muted uppercase tracking-wide px-1">
            <div className="col-span-5">Description</div>
            <div className="col-span-2">Qty</div>
            <div className="col-span-2">Unit Price</div>
            <div className="col-span-2 text-right">Amount</div>
            <div className="col-span-1"></div>
          </div>

          {lineItems.map((li, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 items-center">
              <div className="col-span-5 flex items-center gap-2">
                {lineItemThumbnails[li.description] && (
                  <Thumbnail src={lineItemThumbnails[li.description]} size={28} />
                )}
                <input type="text" value={li.description} placeholder="Description..."
                  onChange={(e) => updateLineItem(i, "description", e.target.value)}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
              <div className="col-span-2">
                <input type="number" min="1" value={li.quantity}
                  onChange={(e) => updateLineItem(i, "quantity", e.target.value)}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
              <div className="col-span-2">
                <input type="number" step="0.01" value={li.unit_price} placeholder="0.00"
                  onChange={(e) => updateLineItem(i, "unit_price", e.target.value)}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary" />
              </div>
              <div className="col-span-2 text-right text-sm font-medium px-1">
                ${li.amount.toFixed(2)}
              </div>
              <div className="col-span-1 text-right">
                {lineItems.length > 1 && (
                  <button onClick={() => removeLineItem(i)}
                    className="text-text-muted hover:text-danger cursor-pointer p-1">
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Totals */}
        <hr className="border-border" />
        <div className="flex justify-end">
          <div className="w-64 space-y-2">
            <div className="flex justify-between text-sm">
              <span className="text-text-muted">Subtotal</span>
              <span className="font-medium">${subtotal.toFixed(2)}</span>
            </div>
            <div className="flex items-center justify-between text-sm gap-2">
              <span className="text-text-muted">Discount</span>
              <div className="flex items-center gap-1">
                <span className="text-text-muted">$</span>
                <input type="number" step="0.01" value={form.discount} onChange={set("discount")}
                  className="w-20 border border-border rounded px-2 py-1 text-sm text-right outline-none focus:border-primary" />
              </div>
            </div>
            <div className="flex items-center justify-between text-sm gap-2">
              <span className="text-text-muted">Tax Rate</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={form.tax_rate}
                  onChange={(e) => {
                    const val = e.target.value;
                    // Allow empty string while typing; clamp on blur
                    setForm((f) => ({ ...f, tax_rate: val }));
                  }}
                  onBlur={(e) => {
                    const pct = Math.min(100, Math.max(0, parseFloat(e.target.value) || 0));
                    setForm((f) => ({ ...f, tax_rate: pct.toString() }));
                  }}
                  className="w-20 border border-border rounded px-2 py-1 text-sm text-right outline-none focus:border-primary"
                />
                <span className="text-text-muted text-xs">%</span>
              </div>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-text-muted">Tax</span>
              <span>${taxAmount.toFixed(2)}</span>
            </div>
            <div className="flex items-center justify-between text-sm gap-2">
              <span className="text-text-muted">Card Processing Fee</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={form.card_fee_rate}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, card_fee_rate: e.target.value }));
                  }}
                  onBlur={(e) => {
                    const pct = Math.min(100, Math.max(0, parseFloat(e.target.value) || 0));
                    setForm((f) => ({ ...f, card_fee_rate: pct.toString() }));
                  }}
                  className="w-20 border border-border rounded px-2 py-1 text-sm text-right outline-none focus:border-primary"
                />
                <span className="text-text-muted text-xs">%</span>
              </div>
            </div>
            {cardFeeAmount > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-text-muted">Card Fee</span>
                <span>${cardFeeAmount.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between text-base font-bold pt-2 border-t border-border">
              <span>Total</span>
              <span>${total.toFixed(2)}</span>
            </div>
          </div>
        </div>

        {/* Notes */}
        <div>
          <label className="block text-sm font-medium mb-1">Notes</label>
          <textarea value={form.notes} onChange={set("notes")} rows={3} placeholder="Invoice notes..."
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary resize-none" />
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t border-border">
          <button onClick={() => navigate(-1)} className="px-4 py-2 text-sm border border-border rounded-lg hover:bg-surface-alt cursor-pointer">
            Cancel
          </button>
          <button onClick={handleSave} disabled={saving || !form.customer_id || !form.invoice_number.trim()}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium disabled:opacity-50 cursor-pointer">
            <Save size={14} /> {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
