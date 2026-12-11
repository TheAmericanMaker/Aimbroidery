/**
 * AIUsageHistory — Full-page AI usage dashboard.
 *
 * Shows daily token bar chart, stats summary, and breakdown for the
 * current billing period. Only useful when the provider is "hosted".
 */

import { useEffect } from "react";
import { Link } from "react-router-dom";
import { BarChart3, ArrowLeft, RefreshCw } from "lucide-react";
import { useAppStore } from "../lib/store";
import {
  formatTokenCount,
  formatMicrodollars,
  getBudgetStatusLabel,
  getBudgetStatusColor,
} from "../lib/ai/budgetSync";
import type { AIUsageDayRow } from "../../shared/types";

export function AIUsageHistory() {
  const aiBudget = useAppStore((s) => s.aiBudget);
  const aiBudgetLoading = useAppStore((s) => s.aiBudgetLoading);
  const refreshAiBudget = useAppStore((s) => s.refreshAiBudget);

  useEffect(() => {
    refreshAiBudget();
  }, []);

  const history = aiBudget?.history ?? [];
  const maxTokens = Math.max(1, ...history.map((d) => d.tokens));

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            to="/settings"
            className="p-1.5 rounded-lg hover:bg-surface-alt text-text-muted hover:text-text transition-colors"
            title="Back to Settings"
          >
            <ArrowLeft size={18} />
          </Link>
          <div className="flex items-center gap-2">
            <BarChart3 size={20} className="text-primary" />
            <h1 className="text-lg font-semibold">AI Usage History</h1>
          </div>
        </div>
        <button
          onClick={refreshAiBudget}
          disabled={aiBudgetLoading}
          className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-border
                     hover:bg-surface-alt transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={12} className={aiBudgetLoading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {!aiBudget && !aiBudgetLoading && (
        <div className="bg-surface border border-border rounded-lg p-8 text-center">
          <p className="text-sm text-text-muted">
            Usage data is only available when using the Aimbroidery AI provider.
          </p>
          <p className="text-xs text-text-muted mt-1">
            Switch to the Aimbroidery provider in Settings → AI to see usage tracking.
          </p>
        </div>
      )}

      {aiBudgetLoading && !aiBudget && (
        <div className="bg-surface border border-border rounded-lg p-8 text-center">
          <RefreshCw size={20} className="animate-spin text-primary mx-auto mb-2" />
          <p className="text-sm text-text-muted">Loading usage data...</p>
        </div>
      )}

      {aiBudget && (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard
              label="Tokens Used"
              value={formatTokenCount(aiBudget.used)}
              sub={`of ${formatTokenCount(aiBudget.budget)}`}
            />
            <StatCard
              label="Requests"
              value={aiBudget.requestCount.toLocaleString()}
              sub={`this month`}
            />
            <StatCard
              label="Total Cost"
              value={formatMicrodollars(aiBudget.costMicros)}
              sub="server-side"
            />
            <StatCard
              label="Status"
              value={getBudgetStatusLabel(aiBudget.status)}
              valueClass={getBudgetStatusColor(aiBudget.status)}
              sub={aiBudget.creditsBalance > 0 ? `${formatTokenCount(aiBudget.creditsBalance)} credits` : "no credits"}
            />
          </div>

          {/* Budget progress bar */}
          <div className="bg-surface border border-border rounded-lg p-4">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-medium">Monthly Budget</span>
              <span className="text-text-muted">
                {Math.min(100, Math.round((aiBudget.used / Math.max(aiBudget.budget, 1)) * 100))}% used
              </span>
            </div>
            <div className="h-3 bg-border rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  aiBudget.used / aiBudget.budget >= 0.9
                    ? "bg-danger"
                    : aiBudget.used / aiBudget.budget >= 0.75
                      ? "bg-orange-500"
                      : "bg-primary"
                }`}
                style={{ width: `${Math.min(100, (aiBudget.used / Math.max(aiBudget.budget, 1)) * 100)}%` }}
              />
            </div>
            {aiBudget.softCap > 0 && (
              <div className="flex items-center justify-between text-[10px] text-text-muted mt-1">
                <span>Soft cap at {formatTokenCount(aiBudget.softCap)}</span>
                <span>Hard cap at {formatTokenCount(aiBudget.budget)}</span>
              </div>
            )}
          </div>

          {/* Daily bar chart */}
          <div className="bg-surface border border-border rounded-lg p-4">
            <h3 className="text-sm font-medium mb-3">Daily Token Usage — {aiBudget.month}</h3>
            {history.length === 0 ? (
              <p className="text-xs text-text-muted py-4 text-center">No usage data for this period.</p>
            ) : (
              <div className="space-y-1">
                {/* Y-axis labels */}
                <div className="flex items-end justify-between text-[10px] text-text-muted mb-1 px-16">
                  <span>0</span>
                  <span>{formatTokenCount(maxTokens)}</span>
                </div>

                {/* Bars */}
                <div className="space-y-0.5">
                  {history.map((day) => (
                    <DayBar key={day.date} day={day} maxTokens={maxTokens} />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Daily breakdown table */}
          {history.length > 0 && (
            <div className="bg-surface border border-border rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface-alt/50">
                    <th className="text-left px-4 py-2 font-medium">Date</th>
                    <th className="text-right px-4 py-2 font-medium">Requests</th>
                    <th className="text-right px-4 py-2 font-medium">Tokens</th>
                    <th className="text-right px-4 py-2 font-medium">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {[...history].reverse().map((day) => (
                    <tr key={day.date} className="border-b border-border/50 last:border-0">
                      <td className="px-4 py-2 text-text-muted">{formatDate(day.date)}</td>
                      <td className="text-right px-4 py-2">{day.requests}</td>
                      <td className="text-right px-4 py-2">{formatTokenCount(day.tokens)}</td>
                      <td className="text-right px-4 py-2">{formatMicrodollars(day.costMicros)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function StatCard({
  label,
  value,
  sub,
  valueClass,
}: {
  label: string;
  value: string;
  sub: string;
  valueClass?: string;
}) {
  return (
    <div className="bg-surface border border-border rounded-lg p-3">
      <div className="text-[10px] text-text-muted uppercase tracking-wide">{label}</div>
      <div className={`text-lg font-semibold mt-0.5 ${valueClass ?? ""}`}>{value}</div>
      <div className="text-[10px] text-text-muted">{sub}</div>
    </div>
  );
}

function DayBar({ day, maxTokens }: { day: AIUsageDayRow; maxTokens: number }) {
  const pct = (day.tokens / maxTokens) * 100;
  const dayLabel = day.date.slice(5); // "MM-DD"

  return (
    <div className="flex items-center gap-2 group">
      <span className="text-[10px] text-text-muted w-12 text-right shrink-0 tabular-nums">
        {dayLabel}
      </span>
      <div className="flex-1 h-4 bg-border/30 rounded overflow-hidden relative">
        <div
          className="h-full bg-primary/80 rounded transition-all duration-300 group-hover:bg-primary"
          style={{ width: `${Math.max(pct, 0.5)}%` }}
        />
      </div>
      <span className="text-[10px] text-text-muted w-14 text-right shrink-0 tabular-nums">
        {formatTokenCount(day.tokens)}
      </span>
    </div>
  );
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", weekday: "short" });
  } catch {
    return iso;
  }
}
