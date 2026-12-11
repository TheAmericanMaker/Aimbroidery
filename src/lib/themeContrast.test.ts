import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const css = readFileSync(join(root, "src/App.css"), "utf8");
const layout = readFileSync(join(root, "src/components/Layout.tsx"), "utf8");

function themeBlock(selector: "@theme" | ".dark") {
  const start = css.indexOf(`${selector} {`);
  const end = css.indexOf("\n}", start);
  if (start < 0 || end < 0) throw new Error(`Missing ${selector} theme block`);
  return css.slice(start, end);
}

function color(block: string, token: string) {
  const match = block.match(new RegExp(`--color-${token}:\\s*(#[0-9a-fA-F]{6})`));
  if (!match?.[1]) throw new Error(`Missing --color-${token}`);
  return match[1];
}

function luminance(hex: string) {
  const channels = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string) {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

describe.each(["@theme", ".dark"] as const)("%s contrast tokens", (selector) => {
  const theme = themeBlock(selector);

  it.each([
    ["text", "surface", 4.5],
    ["text-muted", "surface", 4.5],
    ["primary-text", "surface", 4.5],
    ["success-text", "surface", 4.5],
    ["warning-text", "surface", 4.5],
    ["danger-text", "surface", 4.5],
    ["primary-text", "surface-alt", 4.5],
    ["success-text", "surface-alt", 4.5],
    ["warning-text", "surface-alt", 4.5],
    ["danger-text", "surface-alt", 4.5],
    ["border", "surface", 3],
    ["border", "surface-alt", 3],
    ["status-muted-text", "status-muted-bg", 4.5],
    ["primary-foreground", "primary", 4.5],
    ["success-foreground", "success", 4.5],
    ["warning-foreground", "warning", 4.5],
    ["danger-foreground", "danger", 4.5],
  ])("keeps %s readable against %s", (foreground, background, minimum) => {
    expect(contrast(color(theme, foreground), color(theme, background))).toBeGreaterThanOrEqual(minimum);
  });
});

describe("sidebar controls", () => {
  it("keeps pin and unpin controls visible without hover", () => {
    expect(layout).not.toContain('className="absolute right-2 text-white/0');
    expect(layout.match(/className="absolute right-2 [^"]*text-white\/50/g)).toHaveLength(2);
  });

  it("does not use low-contrast opacity for persistent sidebar labels and controls", () => {
    expect(layout).not.toMatch(/text-white\/(25|30|40)\b/);
  });
});

describe("semantic text utilities", () => {
  it.each(["primary", "success", "warning", "danger"])("maps text-%s to its readable text token", (name) => {
    expect(css).toContain(`.text-${name} { color: var(--color-${name}-text); }`);
  });

  it("maps primary hover text to a readable hover token", () => {
    expect(css).toContain(".hover\\:text-primary-hover:hover { color: var(--color-primary-text-hover); }");
  });

  it("uses semantic foregrounds on solid status actions", () => {
    const sources = [
      "src/components/CloudBackupSettings.tsx",
      "src/components/ConfirmDialog.tsx",
      "src/components/OnboardingWizard.tsx",
      "src/components/UpdateChecker.tsx",
      "src/pages/ThreadInventory.tsx",
    ].map((path) => readFileSync(join(root, path), "utf8")).join("\n");

    expect(sources).not.toMatch(/bg-(success|warning|danger)[^"\n]*text-white/);
  });
});

describe("native select controls", () => {
  it("uses app-owned chrome so WebKit cannot paint a light closed control in dark mode", () => {
    expect(css).toContain("appearance: none;");
    expect(css).toContain("-webkit-appearance: none;");
    expect(css).toContain("select option {");
    expect(css).toContain("color-scheme: dark;");
  });
});
