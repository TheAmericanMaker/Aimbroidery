/**
 * Tests for task dependency "blocked" status derivation (#169).
 *
 * computeEffectiveStatus is the single source of truth for whether a task is
 * blocked by unmet dependencies. The Task Planner UI now applies it at read time
 * (like the background AI runner does) so blocked tasks are visible to users.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("../database", () => ({
  query: vi.fn(),
  execute: vi.fn(),
}));

import { computeEffectiveStatus, parseBlockedBy } from "./taskRepository";
import type { Task, TaskStatus } from "./taskRepository";

function makeTask(id: number, status: TaskStatus, blocked_by = "[]"): Task {
  return { id, status, blocked_by } as Task;
}

describe("computeEffectiveStatus", () => {
  it("reports 'blocked' when a blocker is not done", () => {
    const blocker = makeTask(1, "in_progress");
    const task = makeTask(2, "pending", "[1]");
    expect(computeEffectiveStatus(task, [blocker, task])).toBe("blocked");
  });

  it("reports the raw status once all blockers are done", () => {
    const blocker = makeTask(1, "done");
    const task = makeTask(2, "pending", "[1]");
    expect(computeEffectiveStatus(task, [blocker, task])).toBe("pending");
  });

  it("reports the raw status when there are no blockers", () => {
    const task = makeTask(2, "in_progress");
    expect(computeEffectiveStatus(task, [task])).toBe("in_progress");
  });

  it("never blocks a done or cancelled task", () => {
    const blocker = makeTask(1, "pending");
    expect(computeEffectiveStatus(makeTask(2, "done", "[1]"), [blocker])).toBe("done");
    expect(computeEffectiveStatus(makeTask(3, "cancelled", "[1]"), [blocker])).toBe("cancelled");
  });

  it("falls back to the raw status when blocker context is missing", () => {
    // Mirrors the UI's initial render before allTasks has loaded.
    const task = makeTask(2, "pending", "[1]");
    expect(computeEffectiveStatus(task)).toBe("pending");
  });

  it("blocks when any one of several blockers is unfinished", () => {
    const b1 = makeTask(1, "done");
    const b2 = makeTask(2, "pending");
    const task = makeTask(3, "pending", "[1,2]");
    expect(computeEffectiveStatus(task, [b1, b2, task])).toBe("blocked");
  });
});

describe("parseBlockedBy", () => {
  it("parses a JSON array of numeric ids", () => {
    expect(parseBlockedBy("[1,2,3]")).toEqual([1, 2, 3]);
  });

  it("returns [] for empty or malformed input", () => {
    expect(parseBlockedBy("")).toEqual([]);
    expect(parseBlockedBy("not-json")).toEqual([]);
  });
});
