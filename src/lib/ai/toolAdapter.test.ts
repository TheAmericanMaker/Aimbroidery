/**
 * Tests for skill-execute error handling in the pi-agent-core tool adapter (#173).
 *
 * A throwing skill must not propagate an unhandled exception into pi-agent-core;
 * the wrapper returns a structured error result instead (matching registry.ts's
 * executeSkill pattern).
 */

import { describe, it, expect, vi } from "vitest";

// toolAdapter imports the skills registry and debug logger at module load; stub
// them so the module loads under node without pulling in tauri/database deps.
vi.mock("./skills", () => ({
  getAvailableSkills: vi.fn(() => []),
  registerAllSkills: vi.fn(),
}));
vi.mock("../debugLogger", () => ({
  debugLog: { skill: vi.fn() },
}));

import { wrapSkillExecute } from "./toolAdapter";

function textOf(res: { content: Array<{ text?: string }> }): string {
  return res.content[0]?.text ?? "";
}

describe("wrapSkillExecute", () => {
  it("returns a structured error result when the skill throws (no unhandled throw)", async () => {
    const exec = wrapSkillExecute(async () => {
      throw new Error("boom");
    }, "testSkill");

    // Must resolve, not reject.
    const res = await exec("call-1", {}, undefined, undefined);
    const text = textOf(res);
    expect(text).toContain("Error executing testSkill");
    expect(text).toContain("boom");
  });

  it("coerces non-Error throws to a message", async () => {
    const exec = wrapSkillExecute(async () => {
      throw "string failure";
    }, "oddSkill");
    const res = await exec("call-1", {}, undefined, undefined);
    expect(textOf(res)).toContain("string failure");
  });

  it("passes through a successful skill result", async () => {
    const exec = wrapSkillExecute(async () => "hello data", "okSkill");
    expect(textOf(await exec("call-1", {}, undefined, undefined))).toContain("hello data");
  });

  it("gives a helpful message for empty results", async () => {
    const exec = wrapSkillExecute(async () => "", "emptySkill");
    expect(textOf(await exec("call-1", {}, undefined, undefined))).toContain("returned no data");
  });
});
