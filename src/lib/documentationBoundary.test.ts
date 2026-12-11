import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..", "..");

const CURRENT_GUIDANCE = [
  "README.md",
  "CONTRIBUTING.md",
  "AGENTS.md",
  "CLAUDE.md",
  "DEV-GUIDE.md",
  "docs/LAN-SETUP-GUIDE.md",
  "docs/LAUNCH-CHECKLIST.md",
] as const;

const FORBIDDEN_CURRENT_GUIDANCE = [
  /FeatureGate/,
  /UpgradePrompt/,
  /isFeatureEnabled\s*\(/,
  /src\/lib\/capabilities\.ts/,
  /src\/lib\/license\.ts/,
  /useInvoiceCap/,
  /useLicense/,
  /Starter tier invoice cap/i,
  /concurrent user enforcement per license tier/i,
  /Professional(?: Plus)?\+? tier (?:or higher )?(?:license|required)/i,
  /link a real license key/i,
  /current launch tier model/i,
] as const;

function read(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf-8");
}

describe("open-source service-boundary documentation", () => {
  it("current contributor and user guidance does not reference deleted local gates", () => {
    const offenders: { file: string; pattern: string }[] = [];

    for (const file of CURRENT_GUIDANCE) {
      const content = read(file);
      for (const pattern of FORBIDDEN_CURRENT_GUIDANCE) {
        if (pattern.test(content)) {
          offenders.push({ file, pattern: pattern.toString() });
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("authoritative guidance states the accepted community/hosted boundary", () => {
    for (const file of ["README.md", "CONTRIBUTING.md", "AGENTS.md", "CLAUDE.md"] as const) {
      const content = read(file);
      expect(content, file).toMatch(/all local and self-managed (?:functionality|features)/i);
      expect(content, file).toMatch(/hosted services/i);
      expect(content, file).toMatch(/configuration|authenticated|authentication/i);
    }
  });

  it("the roadmap declares the current boundary and preserves history as history", () => {
    const planning = read("PLANNING.md");
    expect(planning).toMatch(/## Current Product Boundary/);
    expect(planning).toMatch(/Historical phase records below describe behavior at the time/i);
    expect(planning).toMatch(/no local invoice, seat, workstation, or feature-tier limits/i);
  });

  it("maps the authoritative brand and publication decision record", () => {
    for (const file of ["AGENTS.md", "CLAUDE.md"] as const) {
      expect(read(file), file).toContain("docs/BRAND-NAME-REFERENCES.md");
    }

    const decisions = read("docs/BRAND-NAME-REFERENCES.md");
    expect(decisions).toMatch(/No production service domain is implied/i);
    expect(decisions).toMatch(/Decision: NO-GO/i);
    expect(decisions).toMatch(/Rust startup migration/i);
    expect(decisions).toMatch(/fresh public repository|new private repository/i);
  });

  it("makes endpoint ownership and sanitized publication binary launch gates", () => {
    const checklist = read("docs/LAUNCH-CHECKLIST.md");
    expect(checklist).toMatch(/no hard-coded.*(?:unowned|retired).*domain/i);
    expect(checklist).toMatch(/current tree.*secret scan/i);
    expect(checklist).toMatch(/full Git history.*secret scan/i);
    expect(checklist).toMatch(/sanitized.*snapshot/i);
    expect(checklist).toMatch(/support.*(?:owned|verified).*domain/i);
  });
});
