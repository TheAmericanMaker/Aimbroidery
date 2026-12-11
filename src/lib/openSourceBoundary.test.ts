/**
 * Task 1.5 — Open-source boundary test.
 *
 * Ensures local UI feature gates and upgrade/lock presentation are removed.
 * Local features must render unconditionally (subject to RBAC/config, not tier).
 *
 * Excludes:
 *   - *.test.ts / *.test.tsx (test fixtures)
 *   - serviceAvailability files (explicitly excluded)
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";

const SRC = join(__dirname, "..");
const EXCLUDED_PATHS = [
  "src/lib/serviceAvailability.ts",
];

function isExcluded(filePath: string): boolean {
  const rel = relative(SRC, filePath).replace(/\\/g, "/");
  return /\.test\.(ts|tsx)$/.test(rel) || EXCLUDED_PATHS.some((ex) => rel.includes(ex));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full, out);
    } else if (st.isFile() && (full.endsWith(".ts") || full.endsWith(".tsx"))) {
      if (!isExcluded(full)) out.push(full);
    }
  }
  return out;
}

const files = walk(SRC);

describe("Task 1.2: no local UI feature gates remain", () => {
  it("no FeatureGate imports or usages in production code", () => {
    const offenders: { file: string; line: number; text: string }[] = [];
    for (const f of files) {
      const lines = readFileSync(f, "utf-8").split(/\r?\n/);
      lines.forEach((text, idx) => {
        if (/FeatureGate/.test(text) && !/\.test\.(ts|tsx)/.test(f)) {
          offenders.push({ file: relative(SRC, f), line: idx + 1, text: text.trim() });
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("no UpgradePrompt imports or usages in production code", () => {
    const offenders: { file: string; line: number; text: string }[] = [];
    for (const f of files) {
      const lines = readFileSync(f, "utf-8").split(/\r?\n/);
      lines.forEach((text, idx) => {
        if (/UpgradePrompt/.test(text) && !/\.test\.(ts|tsx)/.test(f)) {
          offenders.push({ file: relative(SRC, f), line: idx + 1, text: text.trim() });
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("no isFeatureEnabled calls in production code", () => {
    const offenders: { file: string; line: number; text: string }[] = [];
    for (const f of files) {
      const rel = relative(SRC, f).replace(/\\/g, "/");
      const lines = readFileSync(f, "utf-8").split(/\r?\n/);
      lines.forEach((text, idx) => {
        if (/isFeatureEnabled\s*\(/.test(text)) {
          offenders.push({ file: rel, line: idx + 1, text: text.trim() });
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("integration definitions contain no local tier or feature gate metadata", () => {
    const offenders: { file: string; line: number; text: string }[] = [];
    for (const f of files) {
      const rel = relative(SRC, f).replace(/\\/g, "/");
      if (!rel.includes("integrations/")) continue;
      const lines = readFileSync(f, "utf-8").split(/\r?\n/);
      lines.forEach((text, idx) => {
        if (/required(?:Tier|Feature)/.test(text)) {
          offenders.push({ file: rel, line: idx + 1, text: text.trim() });
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("invoice creation has no local monthly cap enforcement or cap UI", () => {
    const offenders: { file: string; line: number; text: string }[] = [];
    for (const f of files) {
      const lines = readFileSync(f, "utf-8").split(/\r?\n/);
      lines.forEach((text, idx) => {
        if (/InvoiceCap(?:Warning|Progress)|useInvoiceCap|cap\.isAtCap/.test(text)) {
          offenders.push({ file: relative(SRC, f), line: idx + 1, text: text.trim() });
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("workstation sessions have no local seat or workstation-count enforcement", () => {
    const workstationPath = join(SRC, "lib", "workstationSession.ts");
    const storePath = join(SRC, "lib", "store.ts");
    const workstation = readFileSync(workstationPath, "utf-8");
    const store = readFileSync(storePath, "utf-8");

    expect(workstation).not.toMatch(/maxConcurrent|active sessions < limit|rowsAffected === 0/);
    expect(store).not.toMatch(/Maximum concurrent users|maxConcurrentUsers|activeSessions/);
  });
});

describe("Task 1.5: legacy desktop licensing and local tier state are absent", () => {
  it("forbids imports and usages of deleted licensing modules", () => {
    const offenders: { file: string; line: number; text: string }[] = [];
    for (const f of files) {
      const rel = relative(SRC, f).replace(/\\/g, "/");
      const lines = readFileSync(f, "utf-8").split(/\r?\n/);
      lines.forEach((text, idx) => {
        if (/from ["'][^"']*(?:capabilities|\/license)["']|useLicense|hydrateLicense|initLicenseFromTier|getTierLabel|["']license_key["']/.test(text)) {
          offenders.push({ file: rel, line: idx + 1, text: text.trim() });
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("Layout.tsx has no lock presentation tied to features", () => {
    const layoutPath = join(SRC, "components", "Layout.tsx");
    const content = readFileSync(layoutPath, "utf-8");

    // No lock icon usage in nav
    expect(content).not.toMatch(/Lock\s+size=/);
    expect(content).not.toMatch(/isItemLocked/);
    expect(content).not.toMatch(/locked\s*=/);
    expect(content).not.toMatch(/Upgrade Required/);
    expect(content).not.toMatch(/upgradeModalFeature/);
    expect(content).not.toMatch(/isFeatureEnabled/);
    expect(content).not.toMatch(/getTierLabel/);
  });

  it("production UI does not instruct users to activate a local license", () => {
    const offenders: { file: string; line: number; text: string }[] = [];
    for (const f of files) {
      const rel = relative(SRC, f).replace(/\\/g, "/");
      const lines = readFileSync(f, "utf-8").split(/\r?\n/);
      lines.forEach((text, idx) => {
        if (/activate (?:your |a )?license/i.test(text)) {
          offenders.push({ file: rel, line: idx + 1, text: text.trim() });
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
