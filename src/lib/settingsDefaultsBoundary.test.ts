import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const settingsSource = readFileSync(join(root, "src/pages/Settings.tsx"), "utf8");
const layoutSource = readFileSync(join(root, "src/components/Layout.tsx"), "utf8");

describe("first-use interface defaults", () => {
  it("starts every settings section collapsed", () => {
    expect(settingsSource).toContain("useState<Set<string>>(new Set())");
    expect(settingsSource).not.toMatch(/useState<Set<string>>\(\s*new Set\(\[[^\]]+\]\)/);
  });

  it("pins only Settings on a toolbar without saved customization", () => {
    const defaultPins = layoutSource.match(/defaultPinned:\s*true/g) ?? [];

    expect(defaultPins).toHaveLength(1);
    expect(layoutSource).toMatch(/id:\s*"\/settings"[^\n]+defaultPinned:\s*true/);
  });

  it("continues loading and merging saved toolbar customizations", () => {
    expect(layoutSource).toContain('settingsRepo.get("toolbar_config")');
    expect(layoutSource).toContain("setToolbarConfig(mergeConfig(saved, getAvailableItems()))");
    expect(layoutSource).toContain("...saved.pinned.filter");
  });
});
