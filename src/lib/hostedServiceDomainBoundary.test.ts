import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

const ACTIVE_HOSTED_SERVICE_FILES = [
  "src/lib/cloudAuthClient.ts",
  "src/lib/portalSync.ts",
  "src/lib/qbSync.ts",
  "src/lib/ai/agentFactory.ts",
  "src/lib/ai/budgetSync.ts",
  "src/lib/ai/connectionTest.ts",
  "src/pages/QuickBooksSettings.tsx",
  "src/components/AIChat.tsx",
  "src/components/PortalSettings.tsx",
] as const;

describe("hosted service domain boundary", () => {
  it("contains no retired BobbinBoss hostname in active runtime or UI source", () => {
    const offenders = ACTIVE_HOSTED_SERVICE_FILES.filter((path) => /(?:^|\.)bobbinboss\.com/i.test(read(path)));
    expect(offenders).toEqual([]);
  });

  it("does not advertise a hosted service as configured by default", () => {
    const settings = read("src/pages/Settings.tsx");
    expect(settings).not.toContain("Included with your plan. No setup required.");
    expect(settings).toContain("Hosted services are not configured");
  });
});
