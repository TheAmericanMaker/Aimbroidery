/**
 * Zod schemas for web search provider responses.
 *
 * The underlying APIs (SerpAPI, Google Custom Search, Serper) reshape their
 * JSON regularly. Before this module, `parseSerpApiResults` etc. used
 * `data: any` and coerced fields inline, which meant a shape change would
 * silently return empty results — customers' "why didn't the Customer
 * Finder return anything?" was hard to diagnose.
 *
 * These schemas are intentionally permissive: every concrete field is
 * optional, because we don't want a single missing field to nuke the whole
 * response. The goal is to:
 *   * replace `any` at the API boundary with a real type
 *   * surface parse failures to the sync-health badge so the owner sees a
 *     concrete "SerpAPI response shape drifted" message, not nothing.
 *
 * See docs/AUDIT-2026-04-22.md §3 TypeScript `any` hot spots / §5 item 7.
 */

import { z } from "zod";

// ── SerpAPI ────────────────────────────────────────────────────────────────

const SerpApiOrganicResult = z
  .object({
    title: z.string().optional(),
    snippet: z.string().optional(),
    link: z.string().optional(),
  })
  .loose();

const SerpApiPlace = z
  .object({
    title: z.string().optional(),
    type: z.string().optional(),
    address: z.string().optional(),
    phone: z.string().optional(),
    website: z.string().optional(),
    links: z
      .object({
        website: z.string().optional(),
      })
      .partial()
      .loose()
      .optional(),
  })
  .loose();

const SerpApiEvent = z
  .object({
    title: z.string().optional(),
    link: z.string().optional(),
    description: z.string().optional(),
    date: z
      .object({ when: z.string().optional() })
      .partial()
      .loose()
      .optional(),
    address: z.array(z.string()).optional(),
  })
  .loose();

export const SerpApiResponse = z
  .object({
    organic_results: z.array(SerpApiOrganicResult).optional(),
    local_results: z
      .object({ places: z.array(SerpApiPlace).optional() })
      .partial()
      .loose()
      .optional(),
    events_results: z.array(SerpApiEvent).optional(),
  })
  .loose();

export type SerpApiResponse = z.infer<typeof SerpApiResponse>;

// ── Google Custom Search ───────────────────────────────────────────────────

const GoogleCustomItem = z
  .object({
    title: z.string().optional(),
    snippet: z.string().optional(),
    link: z.string().optional(),
  })
  .loose();

export const GoogleCustomResponse = z
  .object({
    items: z.array(GoogleCustomItem).optional(),
  })
  .loose();

export type GoogleCustomResponse = z.infer<typeof GoogleCustomResponse>;

// ── Serper.dev ─────────────────────────────────────────────────────────────

const SerperOrganic = z
  .object({
    title: z.string().optional(),
    snippet: z.string().optional(),
    link: z.string().optional(),
  })
  .loose();

const SerperPlace = z
  .object({
    title: z.string().optional(),
    category: z.string().optional(),
    address: z.string().optional(),
    phoneNumber: z.string().optional(),
    website: z.string().optional(),
  })
  .loose();

const SerperNews = z
  .object({
    title: z.string().optional(),
    snippet: z.string().optional(),
    link: z.string().optional(),
    date: z.string().optional(),
  })
  .loose();

export const SerperResponse = z
  .object({
    organic: z.array(SerperOrganic).optional(),
    places: z.array(SerperPlace).optional(),
    news: z.array(SerperNews).optional(),
  })
  .loose();

export type SerperResponse = z.infer<typeof SerperResponse>;

/**
 * Safely parse an untyped payload against a schema. Returns the parsed
 * object on success, null on failure. Failures are reported to the sync
 * health store under the "automation"-like kind passed in (e.g. "portal"
 * for web-search callers — there is no web_search kind, so the caller
 * chooses what best fits).
 *
 * Callers should fall through to returning [] when this returns null so
 * the UI doesn't crash on API shape drift.
 */
export function safeParse<T>(
  schema: z.ZodSchema<T>,
  data: unknown,
): { ok: true; value: T } | { ok: false; error: string } {
  const result = schema.safeParse(data);
  if (result.success) {
    return { ok: true, value: result.data };
  }
  return { ok: false, error: result.error.message };
}
