import { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Search, X, Zap } from "lucide-react";
import { customerRepo, designRepo, orderRepo } from "../lib/repositories";

interface SearchResult {
  entity_type: string;
  entity_id: number;
  title: string;
  body: string;
}

interface QuickAction {
  label: string;
  description: string;
  path: string;
  keywords: string[];
}

const QUICK_ACTIONS: QuickAction[] = [
  {
    label: "Create Order",
    description: "Create a new order via AI or form",
    path: "/orders/new",
    keywords: ["create order", "new order", "add order"],
  },
  {
    label: "Create Quote",
    description: "Ask AI to create a quote",
    path: "/ai-chat?prompt=Create a quote for",
    keywords: ["create quote", "new quote", "add quote"],
  },
  {
    label: "Create Invoice",
    description: "Ask AI to create an invoice",
    path: "/ai-chat?prompt=Create an invoice for order",
    keywords: ["create invoice", "new invoice", "add invoice"],
  },
  {
    label: "Update Order Status",
    description: "Ask AI to update an order's status",
    path: "/ai-chat?prompt=Update the status of order",
    keywords: ["update status", "change status", "order status"],
  },
  {
    label: "Adjust Inventory",
    description: "Ask AI to adjust inventory levels",
    path: "/ai-chat?prompt=Adjust inventory for",
    keywords: ["adjust inventory", "update inventory", "add stock", "remove stock"],
  },
];

export function SearchModal({ onClose }: { onClose: () => void }) {
  const [searchTerm, setSearchTerm] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    inputRef.current?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (searchTerm.length < 2) {
      setResults([]);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        // Search across multiple tables
        const customers = await customerRepo.search(searchTerm);

        const designs = await designRepo.search(searchTerm);

        const orders = await orderRepo.search(searchTerm);

        const combined: SearchResult[] = [
          ...customers.map((c) => ({
            entity_type: "customer",
            entity_id: c.id,
            title: c.name + (c.company ? ` (${c.company})` : ""),
            body: c.email || "",
          })),
          ...designs.map((d) => ({
            entity_type: "design",
            entity_id: d.id,
            title: d.name,
            body: [d.placement, d.description].filter(Boolean).join(" — "),
          })),
          ...orders.map((o) => ({
            entity_type: "order",
            entity_id: o.id,
            title: `Order ${o.order_number}`,
            body: [o.garment_type, o.notes?.slice(0, 80)].filter(Boolean).join(" — "),
          })),
        ];

        setResults(combined);
      } catch {
        setResults([]);
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [searchTerm]);

  const matchingActions = useMemo(() => {
    if (searchTerm.length < 2) return [];
    const lower = searchTerm.toLowerCase();
    return QUICK_ACTIONS.filter((a) =>
      a.keywords.some((kw) => kw.includes(lower) || lower.includes(kw))
    );
  }, [searchTerm]);

  function handleSelect(result: SearchResult) {
    const routes: Record<string, string> = {
      customer: "/customers",
      design: "/designs",
      order: "/orders",
    };
    navigate(`${routes[result.entity_type]}/${result.entity_id}`);
    onClose();
  }

  function handleQuickAction(action: QuickAction) {
    navigate(action.path);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-start justify-center pt-[15vh] z-50"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Search"
    >
      <div
        className="bg-surface rounded-lg modal w-full max-w-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
          <Search size={18} className="text-text-muted" />
          <input
            ref={inputRef}
            type="text"
            placeholder="Search customers, designs, orders..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="flex-1 outline-none text-sm bg-transparent"
          />
          <button onClick={onClose} className="text-text-muted hover:text-text cursor-pointer">
            <X size={18} />
          </button>
        </div>

        {(matchingActions.length > 0 || results.length > 0) && (
          <ul className="max-h-80 overflow-auto py-2">
            {matchingActions.map((action) => (
              <li key={action.label}>
                <button
                  onClick={() => handleQuickAction(action)}
                  className="w-full text-left px-4 py-2.5 hover:bg-surface-alt flex items-center gap-3 cursor-pointer"
                >
                  <span className="text-xs font-medium text-primary bg-primary/10 px-1.5 py-0.5 rounded flex items-center gap-1">
                    <Zap size={10} />
                    action
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{action.label}</div>
                    <div className="text-xs text-text-muted truncate">{action.description}</div>
                  </div>
                </button>
              </li>
            ))}
            {matchingActions.length > 0 && results.length > 0 && (
              <li className="border-t border-border my-1" />
            )}
            {results.map((r) => (
              <li key={`${r.entity_type}-${r.entity_id}`}>
                <button
                  onClick={() => handleSelect(r)}
                  className="w-full text-left px-4 py-2.5 hover:bg-surface-alt flex items-center gap-3 cursor-pointer"
                >
                  <span className="text-xs font-medium uppercase text-text-muted bg-surface-alt px-1.5 py-0.5 rounded">
                    {r.entity_type}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{r.title}</div>
                    {r.body && (
                      <div className="text-xs text-text-muted truncate">{r.body}</div>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}

        {searchTerm.length >= 2 && results.length === 0 && matchingActions.length === 0 && (
          <div className="px-4 py-8 text-center text-sm text-text-muted">
            No results found for "{searchTerm}"
          </div>
        )}
      </div>
    </div>
  );
}
