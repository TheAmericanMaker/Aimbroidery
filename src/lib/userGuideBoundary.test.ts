import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(join(process.cwd(), "src/pages/UserGuide.tsx"), "utf8");
const appSource = readFileSync(join(process.cwd(), "src/App.tsx"), "utf8");
const keyboardSource = readFileSync(join(process.cwd(), "src/lib/keyboard.tsx"), "utf8");

const requiredSections = [
  "navigation",
  "calendar-tasks",
  "analytics",
  "automation",
  "mailbox",
  "customer-portal",
  "quickbooks",
  "backups-data",
  "trash",
] as const;

const currentShortcuts = ["g k", "g a", "Ctrl+J", "Ctrl+D"] as const;

describe("in-app user guide coverage", () => {
  it.each(requiredSections)("documents the %s workflow", (id) => {
    expect(source).toContain(`id: "${id}"`);
  });

  it.each(currentShortcuts)("documents the %s shortcut", (shortcut) => {
    expect(source).toContain(`keys: "${shortcut}"`);
  });

  it("offers searchable help and an accessible accordion", () => {
    expect(source).toContain("Search the guide");
    expect(source).toContain("filteredSections");
    expect(source).toContain("getSearchText(section.content)");
    expect(source).toContain("aria-expanded={isOpen}");
    expect(source).toContain("aria-controls={`guide-content-${section.id}`}");
  });

  it("links only to routes registered by the application", () => {
    const registeredRoutes = new Set(
      [...appSource.matchAll(/<Route path="([^"]+)"/g)].map((match) => match[1]),
    );
    const guideRoutes = [...source.matchAll(/<GuideLink to="([^"]+)"/g)].map((match) => match[1]);

    expect(guideRoutes.length).toBeGreaterThan(0);
    for (const route of guideRoutes) expect(registeredRoutes).toContain(route);
  });

  it("lists every shortcut defined by the keyboard system", () => {
    const definedShortcuts = new Set(
      [...keyboardSource.matchAll(/keys: "([^"]+)"/g)].map((match) => match[1]),
    );

    for (const shortcut of definedShortcuts) {
      expect(source).toContain(`keys: "${shortcut}"`);
    }
  });

  it("does not describe the current production board as the retired due-date list", () => {
    expect(source).not.toContain("sorted by due date (soonest first)");
  });
});
