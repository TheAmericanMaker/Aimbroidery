/**
 * Tests for the pure logic inside sessionBridge.ts.
 *
 * AUDIT-2026-04-22.md §3 flagged this module as untested despite being
 * load-bearing — the session tree, branching, and compaction reconstruction
 * are where data loss would manifest. The I/O layer (Tauri `writeFile`
 * etc.) is not tested here; it's thin glue and mocking the Tauri fs would
 * add more complexity than it's worth. What we cover:
 *
 *   * `getEntityDir` — path construction
 *   * `getLeafId` / `getBranchParentId` — tree navigation primitives
 *   * `buildSessionContext` — the reconstruction function that turns a
 *     flat list of JSONL entries back into the ordered message history
 *     handed to the AI. Covers linear chains, explicit-leaf branching,
 *     compaction, and settings propagation (model / thinking level).
 */

import { describe, expect, it, vi } from "vitest";

// sessionBridge imports @tauri-apps/plugin-fs at the top of the module, but
// the functions under test here are all pure (no fs calls). Mock the plugin
// with no-ops so the module loads cleanly in a node vitest environment.
vi.mock("@tauri-apps/plugin-fs", () => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
  readFile: vi.fn(),
  readDir: vi.fn(),
  exists: vi.fn().mockResolvedValue(false),
  BaseDirectory: { AppData: 0 },
}));

import {
  buildSessionContext,
  getBranchParentId,
  getEntityDir,
  getLeafId,
  type SessionEntry,
} from "./sessionBridge";

// ---------------------------------------------------------------------------
// Builders — constructing typed SessionEntry literals keeps the test bodies
// focused on the logic rather than boilerplate.
// ---------------------------------------------------------------------------

let _idCounter = 0;
function nextId(): string {
  _idCounter += 1;
  return `id-${_idCounter}`;
}

function makeMessage(
  parentId: string | null,
  role: "user" | "assistant",
  content: string,
  overrides: Partial<{ id: string; provider: string; model: string }> = {},
): SessionEntry {
  return {
    type: "message",
    id: overrides.id ?? nextId(),
    parentId,
    timestamp: new Date().toISOString(),
    message: {
      role,
      content,
      timestamp: Date.now(),
      ...(overrides.provider && overrides.model
        ? { provider: overrides.provider, model: overrides.model }
        : {}),
    } as any,
  };
}

function makeModelChange(
  parentId: string | null,
  provider: string,
  modelId: string,
): SessionEntry {
  return {
    type: "model_change",
    id: nextId(),
    parentId,
    timestamp: new Date().toISOString(),
    provider,
    modelId,
  };
}

function makeThinking(parentId: string | null, level: string): SessionEntry {
  return {
    type: "thinking_level_change",
    id: nextId(),
    parentId,
    timestamp: new Date().toISOString(),
    thinkingLevel: level,
  };
}

function makeCompaction(
  parentId: string | null,
  firstKeptEntryId: string,
  summary: string,
): SessionEntry {
  return {
    type: "compaction",
    id: nextId(),
    parentId,
    timestamp: new Date().toISOString(),
    summary,
    firstKeptEntryId,
    tokensBefore: 1000,
  };
}

// ---------------------------------------------------------------------------
// getEntityDir
// ---------------------------------------------------------------------------

describe("getEntityDir", () => {
  it("returns general directory when no entity is scoped", () => {
    expect(getEntityDir()).toBe("ai-sessions/general");
    expect(getEntityDir(null, null)).toBe("ai-sessions/general");
    expect(getEntityDir(undefined, undefined)).toBe("ai-sessions/general");
  });

  it("scopes by entity type and id when both are provided", () => {
    expect(getEntityDir("order", 42)).toBe("ai-sessions/order--42");
    expect(getEntityDir("design", 7)).toBe("ai-sessions/design--7");
    expect(getEntityDir("customer", 1)).toBe("ai-sessions/customer--1");
  });

  it("falls back to general if entity id is missing", () => {
    // Only type without id shouldn't produce a half-qualified path.
    expect(getEntityDir("order", null)).toBe("ai-sessions/general");
    expect(getEntityDir("order")).toBe("ai-sessions/general");
  });
});

// ---------------------------------------------------------------------------
// getLeafId / getBranchParentId
// ---------------------------------------------------------------------------

describe("getLeafId", () => {
  it("returns null for an empty entry list", () => {
    expect(getLeafId([])).toBe(null);
  });

  it("returns the id of the last entry in the list", () => {
    _idCounter = 0;
    const a = makeMessage(null, "user", "hi");
    const b = makeMessage(a.id, "assistant", "hello");
    const c = makeMessage(b.id, "user", "thanks");
    expect(getLeafId([a, b, c])).toBe(c.id);
  });
});

describe("getBranchParentId", () => {
  it("returns the branch entry's own parentId (the new chain inherits it)", () => {
    _idCounter = 0;
    const a = makeMessage(null, "user", "first");
    const b = makeMessage(a.id, "assistant", "reply");
    const c = makeMessage(b.id, "user", "followup");
    // Branching "from b" means new messages should continue as siblings of b,
    // i.e. with parentId = a.id.
    expect(getBranchParentId([a, b, c], b.id)).toBe(a.id);
  });

  it("returns null when branching from the root (parentId is null)", () => {
    _idCounter = 0;
    const root = makeMessage(null, "user", "root");
    expect(getBranchParentId([root], root.id)).toBe(null);
  });

  it("returns null when the branch id does not exist", () => {
    _idCounter = 0;
    const a = makeMessage(null, "user", "x");
    expect(getBranchParentId([a], "nonexistent-id")).toBe(null);
  });
});

// ---------------------------------------------------------------------------
// buildSessionContext
// ---------------------------------------------------------------------------

describe("buildSessionContext — empty / edge cases", () => {
  it("returns empty context for an empty entry list", () => {
    const ctx = buildSessionContext([]);
    expect(ctx.messages).toEqual([]);
    expect(ctx.thinkingLevel).toBe("off");
    expect(ctx.model).toBe(null);
  });

  it("returns empty context when leafId is explicitly null", () => {
    _idCounter = 0;
    const a = makeMessage(null, "user", "x");
    const ctx = buildSessionContext([a], null);
    expect(ctx.messages).toEqual([]);
  });

  it("uses the last entry as leaf when leafId is undefined", () => {
    _idCounter = 0;
    const a = makeMessage(null, "user", "a");
    const b = makeMessage(a.id, "assistant", "b");
    const ctx = buildSessionContext([a, b]);
    expect(ctx.messages).toHaveLength(2);
    expect((ctx.messages[1] as any).content).toBe("b");
  });
});

describe("buildSessionContext — linear chain reconstruction", () => {
  it("walks root → leaf and emits messages in order", () => {
    _idCounter = 0;
    const a = makeMessage(null, "user", "one");
    const b = makeMessage(a.id, "assistant", "two");
    const c = makeMessage(b.id, "user", "three");
    const ctx = buildSessionContext([a, b, c]);

    expect(ctx.messages.map((m) => (m as any).content)).toEqual([
      "one",
      "two",
      "three",
    ]);
  });

  it("propagates the most recent thinking-level change", () => {
    _idCounter = 0;
    const a = makeMessage(null, "user", "u1");
    const t1 = makeThinking(a.id, "low");
    const b = makeMessage(t1.id, "assistant", "a1");
    const t2 = makeThinking(b.id, "high");
    const c = makeMessage(t2.id, "user", "u2");
    const ctx = buildSessionContext([a, t1, b, t2, c]);

    expect(ctx.thinkingLevel).toBe("high");
  });

  it("propagates explicit model_change entries", () => {
    _idCounter = 0;
    const a = makeMessage(null, "user", "hi");
    const m = makeModelChange(a.id, "anthropic", "claude-sonnet-x");
    const b = makeMessage(m.id, "assistant", "hey");
    const ctx = buildSessionContext([a, m, b]);

    expect(ctx.model).toEqual({
      provider: "anthropic",
      modelId: "claude-sonnet-x",
    });
  });
});

describe("buildSessionContext — branching (explicit leafId)", () => {
  it("walks only the chain from root to the specified leaf, ignoring siblings", () => {
    _idCounter = 0;
    // Tree:
    //   a (user)
    //   └── b (assistant)
    //       ├── c1 (user)  — original branch
    //       └── c2 (user)  — alternate branch
    const a = makeMessage(null, "user", "a");
    const b = makeMessage(a.id, "assistant", "b");
    const c1 = makeMessage(b.id, "user", "original");
    const c2 = makeMessage(b.id, "user", "alternate");

    const ctxOriginal = buildSessionContext([a, b, c1, c2], c1.id);
    expect(ctxOriginal.messages.map((m) => (m as any).content)).toEqual([
      "a",
      "b",
      "original",
    ]);

    const ctxAlternate = buildSessionContext([a, b, c1, c2], c2.id);
    expect(ctxAlternate.messages.map((m) => (m as any).content)).toEqual([
      "a",
      "b",
      "alternate",
    ]);
  });
});

describe("buildSessionContext — compaction", () => {
  it("replaces pre-compaction messages with the summary and preserves post-compaction chain", () => {
    _idCounter = 0;
    // Pre-compaction messages that will be summarised
    const a = makeMessage(null, "user", "way-back-1");
    const b = makeMessage(a.id, "assistant", "way-back-2");
    // The "firstKept" boundary — messages from this point on survive verbatim
    const c = makeMessage(b.id, "user", "recent-1");
    const d = makeMessage(c.id, "assistant", "recent-2");
    // Compaction entry lives on the chain after d
    const comp = makeCompaction(d.id, c.id, "summary-of-a-and-b");
    // Messages after compaction
    const e = makeMessage(comp.id, "user", "after-compact-1");

    const ctx = buildSessionContext([a, b, c, d, comp, e]);

    const contents = ctx.messages.map((m) => (m as any).content);
    // Expect: [summary marker], recent-1, recent-2, after-compact-1
    expect(contents[0]).toContain("summary-of-a-and-b");
    expect(contents.slice(1)).toEqual([
      "recent-1",
      "recent-2",
      "after-compact-1",
    ]);
  });

  it("drops all kept messages before firstKeptEntryId", () => {
    _idCounter = 0;
    const a = makeMessage(null, "user", "dropped-1");
    const b = makeMessage(a.id, "assistant", "dropped-2");
    const c = makeMessage(b.id, "user", "dropped-3");
    const d = makeMessage(c.id, "assistant", "kept-start");
    const comp = makeCompaction(d.id, d.id, "summary");

    const ctx = buildSessionContext([a, b, c, d, comp]);
    const contents = ctx.messages.map((m) => (m as any).content);

    // Summary first, then only "kept-start"
    expect(contents[0]).toContain("summary");
    expect(contents.slice(1)).toEqual(["kept-start"]);
  });
});
