/**
 * budgetSync.ts — Desktop-side AI budget polling.
 *
 * Since pi-ai's streamSimple() abstracts away HTTP response headers,
 * the desktop cannot directly read the X-BB-Budget-* headers set by
 * the server on POST /ai/messages.  Instead, we poll GET /ai/usage
 * after each AI request to sync budget state into Zustand.
 *
 * Only active when the AI provider is "hosted" (cloud proxy).
 * BYOK providers (Anthropic, OpenAI, Ollama) have no server-side budget.
 */

import { settingsRepo } from "../repositories";
import { getToken } from "../cloudAuthClient";
import { getHostedApiEndpoint } from "../hostedServiceConfig";
import { debugLog } from "../debugLogger";
import type { AIUsageResponse, BudgetStatus } from "../../../shared/types";
import { normalizeProviderType } from "./providerSettings";
import { HOSTED_SERVICES_ENABLED } from "../featureFlags";

// Re-export for convenience
export type { AIUsageResponse, BudgetStatus };

// ── Fetch usage ─────────────────────────────────────────────────────────────

/**
 * Fetch the current month's AI usage from the cloud backend.
 * Returns null if the provider isn't hosted, no token exists,
 * or the request fails (network offline, etc.).
 */
export async function fetchAIUsage(): Promise<AIUsageResponse | null> {
  if (!HOSTED_SERVICES_ENABLED) return null;
  const provider = normalizeProviderType(await settingsRepo.get("ai_provider"));
  if (provider !== "hosted") return null;

  const token = await getToken();
  if (!token) {
    debugLog.ai("WARN", "Cannot fetch AI usage — no cloud auth token");
    return null;
  }

  const endpoint = await getHostedApiEndpoint();
  if (!endpoint) {
    debugLog.ai("WARN", "Cannot fetch AI usage — hosted services are not configured");
    return null;
  }

  try {
    const res = await fetch(`${endpoint}/ai/usage`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) {
      debugLog.ai("WARN", `AI usage fetch failed: HTTP ${res.status}`);
      return null;
    }

    const data = (await res.json()) as AIUsageResponse;
    debugLog.ai("INFO", "AI usage synced", {
      month: data.month,
      used: data.used,
      budget: data.budget,
      status: data.status,
    });

    return data;
  } catch (err: any) {
    // Network errors are expected when offline — don't spam logs
    debugLog.ai("WARN", `AI usage fetch error: ${err?.message || "unknown"}`);
    return null;
  }
}

// ── Budget status helpers ───────────────────────────────────────────────────

/** Human-readable label for a budget status. */
export function getBudgetStatusLabel(status: BudgetStatus): string {
  switch (status) {
    case "ok":
      return "OK";
    case "warning_50":
      return "50% used";
    case "warning_75":
      return "75% used";
    case "warning_90":
      return "90% used";
    case "soft_cap":
      return "Soft cap reached";
    case "hard_cap":
      return "Budget exhausted";
    default:
      return "Unknown";
  }
}

/** CSS color class for a budget status badge. */
export function getBudgetStatusColor(status: BudgetStatus): string {
  switch (status) {
    case "ok":
    case "warning_50":
      return "text-muted";
    case "warning_75":
      return "text-warning";
    case "warning_90":
      return "text-orange-500";
    case "soft_cap":
      return "text-danger";
    case "hard_cap":
      return "text-danger font-semibold";
    default:
      return "text-muted";
  }
}

/** Whether a budget status should show the badge at all. */
export function shouldShowBudgetBadge(status: BudgetStatus): boolean {
  return status !== "ok";
}

/** Format token count for display (e.g., 1234567 → "1.2M"). */
export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(1)}K`;
  }
  return String(tokens);
}

/**
 * Get the URL for the hosted Buy Credits page when an API is configured.
 */
export async function getPortalCreditsUrl(): Promise<string | null> {
  const endpoint = await getHostedApiEndpoint();
  return endpoint ? `${endpoint}/portal/ui/buy-credits.html` : null;
}

/** Format microdollars as a dollar amount (e.g., 1500000 → "$1.50"). */
export function formatMicrodollars(micros: number): string {
  const dollars = micros / 1_000_000;
  if (dollars >= 1) {
    return `$${dollars.toFixed(2)}`;
  }
  if (dollars >= 0.01) {
    return `$${dollars.toFixed(3)}`;
  }
  return `$${dollars.toFixed(4)}`;
}
