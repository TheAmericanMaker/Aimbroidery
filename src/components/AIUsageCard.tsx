/**
 * AIUsageCard — Displays AI usage summary and budget status.
 *
 * Shown in Settings → AI section when the provider is Aimbroidery hosted AI.
 * Shows a progress bar, token counts, estimated days remaining,
 * credit balance, and a link to the full usage history page.
 */

import { useEffect } from "react";
import { Link } from "react-router-dom";
import { BarChart3, RefreshCw, ExternalLink } from "lucide-react";
import { useAppStore } from "../lib/store";
import {
  formatTokenCount,
  formatMicrodollars,
  getBudgetStatusLabel,
  getBudgetStatusColor,
} from "../lib/ai/budgetSync";

export function AIUsageCard() {
  const aiBudget = useAppStore((s) => s.aiBudget);
  const aiBudgetLoading = useAppStore((s) => s.aiBudgetLoading);
  const refreshAiBudget = useAppStore((s) => s.refreshAiBudget);

  useEffect(() => {
    refreshAiBudget();
  }, []);

  // Only show for Aimbroidery AI provider — BYOK has no server-side budget
  // If budget is null after loading, the provider likely isn't Aimbroidery AI
  if (!aiBudget && !aiBudgetLoading) return null;

  const usagePercent = aiBudget
    ? Math.min(100, Math.round((aiBudget.used / Math.max(aiBudget.budget, 1)) * 100))
    : 0;

  // Estimate days remaining based on daily average
  const daysRemaining = (() => {
    if (!aiBudget || !aiBudget.history.length) return null;
    const totalDailyTokens = aiBudget.history.reduce((sum, d) => sum + d.tokens, 0);
    const avgPerDay = totalDailyTokens / aiBudget.history.length;
    if (avgPerDay <= 0) return null;
    const remaining = Math.max(0, aiBudget.budget - aiBudget.used);
    return Math.round(remaining / avgPerDay);
  })();

  // Progress bar color
  const barColor = !aiBudget ? "bg-border"
    : usagePercent >= 90 ? "bg-danger"
    : usagePercent >= 75 ? "bg-orange-500"
    : usagePercent >= 50 ? "bg-warning"
    : "bg-primary";

  return (
    <div className="mt-4 border border-border rounded-lg p-4 bg-surface-alt/30">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <BarChart3 size={14} className="text-primary" />
          <h4 className="text-sm font-medium">Usage & Credits</h4>
        </div>
        <button
          onClick={refreshAiBudget}
          disabled={aiBudgetLoading}
          className="p-1 rounded hover:bg-surface-alt text-text-muted hover:text-text transition-colors cursor-pointer disabled:opacity-50"
          title="Refresh usage"
        >
          <RefreshCw size={12} className={aiBudgetLoading ? "animate-spin" : ""} />
        </button>
      </div>

      {aiBudgetLoading && !aiBudget ? (
        <div className="text-xs text-text-muted">Loading usage data...</div>
      ) : aiBudget ? (
        <div className="space-y-3">
          {/* Progress bar */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="text-text-muted">
                {formatTokenCount(aiBudget.used)} / {formatTokenCount(aiBudget.budget)} tokens
              </span>
              <span className={getBudgetStatusColor(aiBudget.status)}>
                {getBudgetStatusLabel(aiBudget.status)}
              </span>
            </div>
            <div className="h-2 bg-border rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                style={{ width: `${usagePercent}%` }}
              />
            </div>
          </div>

          {/* Stats row */}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <div className="text-[10px] text-text-muted uppercase tracking-wide">Requests</div>
              <div className="text-sm font-medium">{aiBudget.requestCount.toLocaleString()}</div>
            </div>
            <div>
              <div className="text-[10px] text-text-muted uppercase tracking-wide">Cost</div>
              <div className="text-sm font-medium">{formatMicrodollars(aiBudget.costMicros)}</div>
            </div>
            <div>
              <div className="text-[10px] text-text-muted uppercase tracking-wide">
                {aiBudget.creditsBalance > 0 ? "Credits" : "Est. Days Left"}
              </div>
              <div className="text-sm font-medium">
                {aiBudget.creditsBalance > 0
                  ? formatTokenCount(aiBudget.creditsBalance)
                  : daysRemaining !== null
                    ? `~${daysRemaining}`
                    : "—"
                }
              </div>
            </div>
          </div>

          {/* Period & link */}
          <div className="flex items-center justify-between pt-1 border-t border-border/50">
            <span className="text-[10px] text-text-muted">
              Billing period: {aiBudget.month}
            </span>
            <Link
              to="/ai-usage"
              className="flex items-center gap-1 text-[10px] text-primary hover:underline"
            >
              View full history
              <ExternalLink size={9} />
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
