import { useEffect, useState, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import { RefreshCw, AlertTriangle, Zap, Filter } from "lucide-react";
import { orderRepo, settingsRepo } from "../lib/repositories";
import { StatusConfirm } from "../components/StatusConfirm";
import { orderStatusColors } from "../lib/statusColors";
import { logStatusChange } from "../lib/statusLog";
import { useAppStore } from "../lib/store";

interface Order {
  id: number;
  order_number: string;
  customer_name: string;
  status: string;
  due_date: string | null;
  garment_type: string | null;
  garment_color: string | null;
  quantity: number;
  rush: number;
  machine_assignment: string | null;
}

const columns = [
  { status: "approved", label: "Approved", color: "border-primary/30 bg-info-light" },
  { status: "in_production", label: "In Production", color: "border-warning/30 bg-warning-light" },
  { status: "completed", label: "Completed", color: "border-success/30 bg-success-light" },
  { status: "delivered", label: "Delivered", color: "border-success/50 bg-status-green-strong-bg" },
];

export function ProductionQueue() {
  const currentUser = useAppStore((s) => s.currentUser);
  const [orders, setOrders] = useState<Order[]>([]);
  const [machineFilter, setMachineFilter] = useState("all");
  const [machineNames, setMachineNames] = useState<string[]>([]);
  const [pendingMove, setPendingMove] = useState<{ orderId: number; newStatus: string } | null>(null);

  // Pointer-based drag state
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const columnRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragStartPos = useRef<{ x: number; y: number } | null>(null);
  const isDragging = useRef(false);
  const dropTargetRef = useRef<string | null>(null);

  const loadOrders = useCallback(async () => {
    const rows = await orderRepo.getForProduction();
    setOrders(rows);

    const val = await settingsRepo.get("machine_names");
    if (val) {
      setMachineNames(val.split(",").map((s) => s.trim()).filter(Boolean));
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  function isOverdue(dueDate: string | null): boolean {
    if (!dueDate) return false;
    return new Date(dueDate) < new Date(new Date().toISOString().split("T")[0]);
  }

  async function moveOrder(orderId: number, newStatus: string) {
    const order = orders.find((o) => o.id === orderId);
    if (order && order.status !== newStatus) {
      await logStatusChange("order", orderId, order.status, newStatus, currentUser?.id);
    }
    await orderRepo.updateStatus(orderId, newStatus);
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status: newStatus } : o))
    );
    setPendingMove(null);
  }

  // --- Pointer-based drag-and-drop ---
  function handlePointerDown(e: React.PointerEvent, orderId: number) {
    // Ignore if clicking a link
    if ((e.target as HTMLElement).closest("a")) return;
    dragStartPos.current = { x: e.clientX, y: e.clientY };
    isDragging.current = false;

    const handlePointerMove = (ev: PointerEvent) => {
      const dx = ev.clientX - dragStartPos.current!.x;
      const dy = ev.clientY - dragStartPos.current!.y;

      // Only start drag after 5px movement to avoid blocking clicks
      if (!isDragging.current && Math.abs(dx) + Math.abs(dy) < 5) return;

      if (!isDragging.current) {
        isDragging.current = true;
        setDraggedId(orderId);
      }

      setGhostPos({ x: ev.clientX, y: ev.clientY });

      // Determine which column we're over
      let found: string | null = null;
      for (const [status, el] of columnRefs.current.entries()) {
        const rect = el.getBoundingClientRect();
        if (ev.clientX >= rect.left && ev.clientX <= rect.right &&
            ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
          found = status;
          break;
        }
      }
      setDropTarget(found);
      dropTargetRef.current = found;
    };

    const handlePointerUp = () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);

      if (isDragging.current && dropTargetRef.current) {
        const order = orders.find((o) => o.id === orderId);
        if (order && order.status !== dropTargetRef.current) {
          setPendingMove({ orderId, newStatus: dropTargetRef.current });
        }
      }

      isDragging.current = false;
      dragStartPos.current = null;
      setDraggedId(null);
      setGhostPos(null);
      setDropTarget(null);
      dropTargetRef.current = null;
    };

    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);
  }

  const filteredOrders = machineFilter === "all"
    ? orders
    : machineFilter === "unassigned"
      ? orders.filter((o) => !o.machine_assignment)
      : orders.filter((o) => o.machine_assignment === machineFilter);

  const columnCounts = columns.map((col) => ({
    ...col,
    count: filteredOrders.filter((o) => o.status === col.status).length,
  }));

  const draggedOrder = draggedId ? orders.find((o) => o.id === draggedId) : null;

  return (
    <div className="p-6 h-full flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-2xl font-bold">Production Queue</h1>
        <div className="flex items-center gap-3">
          {machineNames.length > 0 && (
            <div className="flex items-center gap-1">
              <Filter size={14} className="text-text-muted" />
              <select
                value={machineFilter}
                onChange={(e) => setMachineFilter(e.target.value)}
                className="border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface cursor-pointer"
              >
                <option value="all">All machines</option>
                <option value="unassigned">Unassigned</option>
                {machineNames.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
          )}
          <button
            onClick={loadOrders}
            className="flex items-center gap-2 border border-border px-3 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer"
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>
      </div>

      {/* Drag-drop confirmation */}
      {pendingMove && (
        <div className="mb-3 flex items-center gap-3">
          <span className="text-sm text-text-muted">
            Move <strong>{orders.find((o) => o.id === pendingMove.orderId)?.order_number}</strong>:
          </span>
          <StatusConfirm
            newStatus={pendingMove.newStatus}
            badgeClass={orderStatusColors[pendingMove.newStatus]}
            onConfirm={() => moveOrder(pendingMove.orderId, pendingMove.newStatus)}
            onCancel={() => setPendingMove(null)}
          />
        </div>
      )}

      {/* Kanban board */}
      <div className="flex-1 grid grid-cols-4 gap-4 min-h-0">
        {columnCounts.map((col) => (
          <div
            key={col.status}
            ref={(el) => { if (el) columnRefs.current.set(col.status, el); }}
            className={`flex flex-col min-h-0 transition-all ${
              dropTarget === col.status && draggedId ? "ring-2 ring-primary/50 rounded-lg" : ""
            }`}
          >
            {/* Column header */}
            <div className={`rounded-t-lg border-t-4 px-3 py-2 ${col.color}`}>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm">{col.label}</span>
                <span className="text-xs bg-white/60 px-2 py-0.5 rounded-full font-medium">
                  {col.count}
                </span>
              </div>
            </div>

            {/* Column body */}
            <div className="flex-1 bg-surface-alt/50 border border-t-0 border-border rounded-b-lg p-2 space-y-2 overflow-y-auto">
              {filteredOrders
                .filter((o) => o.status === col.status)
                .map((order) => (
                  <div
                    key={order.id}
                    onPointerDown={(e) => handlePointerDown(e, order.id)}
                    className={`bg-surface rounded-lg border p-3 cursor-grab active:cursor-grabbing transition-all hover:shadow-md select-none ${
                      draggedId === order.id ? "opacity-40 scale-95" : ""
                    } ${
                      order.rush ? "border-danger/30 bg-danger-light/30" : "border-border"
                    } ${
                      isOverdue(order.due_date) && col.status !== "completed" && col.status !== "delivered"
                        ? "ring-2 ring-danger/30"
                        : ""
                    }`}
                  >
                    <div className="flex items-start justify-between mb-1">
                      <Link
                        to={`/orders/${order.id}`}
                        className="text-primary hover:text-primary-hover font-medium text-sm"
                      >
                        {order.order_number}
                      </Link>
                      <div className="flex items-center gap-1">
                        {order.rush === 1 && (
                          <span title="Rush order">
                            <Zap size={14} className="text-red-500 fill-red-500" />
                          </span>
                        )}
                        {isOverdue(order.due_date) && col.status !== "completed" && col.status !== "delivered" && (
                          <span title="Overdue">
                            <AlertTriangle size={14} className="text-red-500" />
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-sm text-text-muted mb-1">{order.customer_name}</div>

                    <div className="flex items-center gap-2 text-xs text-text-muted">
                      {order.garment_type && (
                        <span>{order.garment_type}{order.garment_color ? ` (${order.garment_color})` : ""}</span>
                      )}
                      <span>x{order.quantity}</span>
                    </div>

                    {order.due_date && (
                      <div className={`text-xs mt-1 ${
                        isOverdue(order.due_date) && col.status !== "completed" && col.status !== "delivered"
                          ? "text-red-600 font-medium"
                          : "text-text-muted"
                      }`}>
                        Due: {order.due_date}
                      </div>
                    )}

                    {order.machine_assignment && (
                      <div className="text-xs mt-1 bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded inline-block">
                        {order.machine_assignment}
                      </div>
                    )}
                  </div>
                ))}

              {filteredOrders.filter((o) => o.status === col.status).length === 0 && (
                <div className="text-center text-text-muted text-xs py-8 opacity-60">
                  Drop orders here
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Drag ghost that follows the pointer */}
      {draggedId && ghostPos && draggedOrder && (
        <div
          className="fixed pointer-events-none z-50 bg-surface rounded-lg border border-primary shadow-lg p-3 w-56 opacity-90 -translate-x-1/2 -translate-y-1/2"
          style={{ left: ghostPos.x, top: ghostPos.y }}
        >
          <div className="font-medium text-sm">{draggedOrder.order_number}</div>
          <div className="text-xs text-text-muted">{draggedOrder.customer_name}</div>
        </div>
      )}
    </div>
  );
}
