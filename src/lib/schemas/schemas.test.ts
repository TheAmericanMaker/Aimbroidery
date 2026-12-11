import { describe, expect, it } from "vitest";
import { ActionPayload, TriggerFilter, safeParse } from "./automation";
import { SerperResponse, safeParse as safeParseWeb } from "./webSearch";

// Guards the zod 3 -> 4 migration: record keys, loose objects keeping unknown
// keys, and the { ok, error } contract of the safeParse helpers.
describe("automation schemas (zod 4)", () => {
  it("accepts a primitive-valued trigger filter and an absent one", () => {
    const filter = { new_status: "approved", qty: 3, rush: true, note: null };
    expect(safeParse(TriggerFilter, filter)).toEqual({ ok: true, value: filter });
    expect(safeParse(TriggerFilter, undefined)).toEqual({ ok: true, value: undefined });
  });

  it("rejects nested objects in a trigger filter with a string error", () => {
    const result = safeParse(TriggerFilter, { nested: { a: 1 } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(typeof result.error).toBe("string");
  });

  it("keeps unknown keys on action payloads", () => {
    const payload = { subject: "Ready", extra_field: 42 };
    expect(safeParse(ActionPayload, payload)).toEqual({ ok: true, value: payload });
  });

  it("rejects a wrongly typed action payload field", () => {
    expect(safeParse(ActionPayload, { subject: 7 }).ok).toBe(false);
  });
});

describe("web search schemas (zod 4)", () => {
  it("keeps unknown provider fields", () => {
    const parsed = safeParseWeb(SerperResponse, { organic: [], searchParameters: { q: "x" } });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toHaveProperty("searchParameters");
  });
});
