import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Edit, ShoppingCart, Palette } from "lucide-react";
import { customerRepo, orderRepo, designRepo } from "../lib/repositories";
import { orderStatusColors, designStatusColors } from "../lib/statusColors";
import { QBSyncBadge } from "../components/QBSyncBadge";

interface Customer {
  id: number;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  created_at: string;
}

interface CustomerOrder {
  id: number;
  order_number: string;
  status: string;
  due_date: string | null;
  garment_type: string | null;
  total_price: number | null;
}

interface CustomerDesign {
  id: number;
  name: string;
  placement: string | null;
  status: string;
}

export function CustomerDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [designs, setDesigns] = useState<CustomerDesign[]>([]);

  useEffect(() => {
    loadCustomer();
  }, [id]);

  async function loadCustomer() {
    const row = await customerRepo.getById(Number(id));
    setCustomer(row || null);

    const orderRows = await orderRepo.getByCustomerId(Number(id));
    setOrders(orderRows);

    const designRows = await designRepo.getByCustomerId(Number(id));
    setDesigns(designRows);
  }

  if (!customer) {
    return (
      <div className="p-6">
        <p className="text-text-muted">Loading...</p>
      </div>
    );
  }

  const statusColors = orderStatusColors;

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <button
        onClick={() => navigate("/customers")}
        className="flex items-center gap-1 text-sm text-text-muted hover:text-text mb-4 cursor-pointer"
      >
        <ArrowLeft size={16} /> All Customers
      </button>

      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">{customer.name}</h1>
          {customer.company && <p className="text-text-muted">{customer.company}</p>}
          <div className="mt-1">
            <QBSyncBadge entityType="customer" entityId={customer.id} />
          </div>
        </div>
        <button
          onClick={() => navigate(`/customers/${id}/edit`)}
          className="flex items-center gap-2 border border-border px-3 py-1.5 rounded-lg hover:bg-surface-alt text-sm cursor-pointer"
        >
          <Edit size={14} /> Edit
        </button>
      </div>

      {/* Contact info */}
      <div className="bg-surface rounded-lg border border-border p-4 mb-6 grid grid-cols-2 gap-4">
        <div>
          <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Email</div>
          <div className="text-sm">{customer.email || "—"}</div>
        </div>
        <div>
          <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Phone</div>
          <div className="text-sm">{customer.phone || "—"}</div>
        </div>
        <div className="col-span-2">
          <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Address</div>
          <div className="text-sm whitespace-pre-line">{customer.address || "—"}</div>
        </div>
        {customer.notes && (
          <div className="col-span-2">
            <div className="text-xs text-text-muted uppercase tracking-wide mb-1">Notes</div>
            <div className="text-sm whitespace-pre-line">{customer.notes}</div>
          </div>
        )}
      </div>

      {/* Orders */}
      <div className="bg-surface rounded-lg border border-border mb-6">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="font-semibold flex items-center gap-2">
            <ShoppingCart size={16} /> Orders ({orders.length})
          </h2>
          <Link
            to={`/orders/new?customer=${id}`}
            className="text-sm text-primary hover:text-primary-hover"
          >
            + New Order
          </Link>
        </div>
        {orders.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-text-muted">No orders yet</p>
        ) : (
          <div className="divide-y divide-border">
            {orders.map((o) => (
              <Link key={o.id} to={`/orders/${o.id}`} className="flex items-center justify-between px-4 py-2.5 hover:bg-surface-alt">
                <div>
                  <span className="text-sm font-medium text-primary">{o.order_number}</span>
                  {o.garment_type && <span className="text-xs text-text-muted ml-2">{o.garment_type}</span>}
                </div>
                <div className="flex items-center gap-3">
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[o.status] || ""}`}>
                    {o.status.replace("_", " ")}
                  </span>
                  {o.total_price != null && (
                    <span className="text-sm text-text-muted">${o.total_price.toFixed(2)}</span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* Designs */}
      <div className="bg-surface rounded-lg border border-border">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="font-semibold flex items-center gap-2">
            <Palette size={16} /> Designs ({designs.length})
          </h2>
          <Link
            to={`/designs/new?customer=${id}`}
            className="text-sm text-primary hover:text-primary-hover"
          >
            + New Design
          </Link>
        </div>
        {designs.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-text-muted">No designs yet</p>
        ) : (
          <div className="divide-y divide-border">
            {designs.map((d) => (
              <Link key={d.id} to={`/designs/${d.id}`} className="flex items-center justify-between px-4 py-2.5 hover:bg-surface-alt">
                <div>
                  <span className="text-sm font-medium text-primary">{d.name}</span>
                  {d.placement && <span className="text-xs text-text-muted ml-2">{d.placement}</span>}
                </div>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${designStatusColors[d.status] || ""}`}>
                  {d.status.replace("_", " ")}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
