/**
 * Zod schemas for automation engine rule payloads.
 *
 * Rule `trigger_filter` and `action_payload` are stored as JSON blobs in
 * the `automation_rules` table. Before this module the engine parsed them
 * with a bare `JSON.parse` returning `Record<string, any>`, which meant a
 * malformed or stale-shape rule row would silently misbehave rather than
 * surfacing the problem.
 *
 * Schemas are permissive (every field optional) because the existing
 * engine already defaults missing fields gracefully. The purpose is to:
 *   * put a named type at the boundary
 *   * record parse failures on the sync-health badge so the owner can see
 *     "rule N has a malformed payload" instead of silent nothing-happens
 *
 * See docs/AUDIT-2026-04-22.md §5 item 7.
 */

import { z } from "zod";

// ── Trigger filter ─────────────────────────────────────────────────────────

/**
 * Trigger filters are arbitrary key/value matchers on the entity, e.g.
 *   { new_status: "approved" }
 *   { entity_type: "order" }
 */
export const TriggerFilter = z
  .record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.null(), z.undefined()]),
  )
  .optional();

export type TriggerFilter = z.infer<typeof TriggerFilter>;

// ── Action payload ─────────────────────────────────────────────────────────

/**
 * Shape of `automation_rules.action_payload` for any of the three current
 * action types. The fields a given row uses depend on its `action_type`
 * column; they're folded into one schema here because that's how the
 * executor reads it (a single `payload` bag with optional fields).
 */
export const ActionPayload = z
  .object({
    // send_email
    to_field: z.string().optional(), // e.g. "customer_email"
    subject: z.string().optional(),
    body: z.string().optional(),
    // update_status
    new_status: z.string().optional(),
    // log_note
    note: z.string().optional(),
  })
  .loose();

export type ActionPayload = z.infer<typeof ActionPayload>;

/**
 * Safe-parse helper. Returns `{ ok: true, value }` on success, or
 * `{ ok: false, error }` when the input is malformed. Callers should feed
 * `value` back into their normal code path (because schemas are
 * permissive, a parsed value always has the expected TS shape) and should
 * record the error on failure so it surfaces on the sync-health badge.
 */
export function safeParse<T>(
  schema: z.ZodSchema<T>,
  data: unknown,
): { ok: true; value: T } | { ok: false; error: string } {
  const result = schema.safeParse(data);
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, error: result.error.message };
}
