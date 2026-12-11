import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Clock } from "lucide-react";
import { getStatusHistory, type EntityType, type StatusChange } from "../lib/statusLog";

interface StatusHistoryProps {
  entityType: EntityType;
  entityId: number;
  statusColors: Record<string, string>;
  /** Increment this to trigger a refresh */
  refreshKey?: number;
}

export function StatusHistory({ entityType, entityId, statusColors, refreshKey }: StatusHistoryProps) {
  const [history, setHistory] = useState<StatusChange[]>([]);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    getStatusHistory(entityType, entityId).then(setHistory);
  }, [entityType, entityId, refreshKey]);

  if (history.length === 0) return null;

  return (
    <div className="mt-2">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1 text-xs text-text-muted hover:text-text cursor-pointer"
      >
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Clock size={11} />
        <span>Status history ({history.length})</span>
      </button>
      {expanded && (
        <div className="mt-1.5 space-y-1 ml-1 border-l-2 border-border pl-3">
          {history.map((h) => (
            <div key={h.id} className="flex items-center gap-2 text-xs">
              <span className="text-text-muted whitespace-nowrap">
                {new Date(h.changed_at + "Z").toLocaleDateString(undefined, {
                  month: "short", day: "numeric", year: "numeric",
                  hour: "numeric", minute: "2-digit",
                })}
              </span>
              <span className={`px-1.5 py-0.5 rounded-full ${statusColors[h.old_status] || "bg-status-gray-bg text-status-gray-text"}`}>
                {h.old_status.replace(/_/g, " ")}
              </span>
              <span className="text-text-muted">&rarr;</span>
              <span className={`px-1.5 py-0.5 rounded-full ${statusColors[h.new_status] || "bg-status-gray-bg text-status-gray-text"}`}>
                {h.new_status.replace(/_/g, " ")}
              </span>
              {h.user_display_name && (
                <span className="text-text-muted italic">by {h.user_display_name}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
