import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

function walkMarkdown(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory() && [".git", "node_modules", "target", "dist"].includes(entry.name)) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return walkMarkdown(path);
    return entry.isFile() && entry.name.endsWith(".md") ? [path] : [];
  });
}

describe("public source snapshot boundaries", () => {
  it("does not contain proprietary implementations or generated runtime artifacts", () => {
    for (const privateDirectory of ["server", "admin", "infra", ".codecarto", ".hermes"]) {
      expect(existsSync(join(root, privateDirectory)), privateDirectory).toBe(false);
    }
    expect(existsSync(join(root, "marketing-site.html"))).toBe(false);

    expect(read(".gitignore")).toContain("*.tsbuildinfo");
    expect(read(".gitignore")).toContain("*.pid");

    const developerGuide = read("DEV-GUIDE.md");
    expect(developerGuide).not.toContain("| `server/` |");
    expect(developerGuide).not.toContain("| `admin/` |");
    expect(developerGuide).not.toContain("## Cloud Server (Local Docker Testing)");
    expect(developerGuide).not.toContain("cd server &&");
    expect(developerGuide).not.toContain("server/Dockerfile");
    expect(developerGuide).toContain("## Hosted Companion Boundary");
    for (const hostedDoc of [
      "ADMIN-CONSOLE-DESIGN",
      "AI-USAGE-BILLING",
      "CLOUD-AUTH-DEFECT-RESOLUTION",
      "CLOUD-CUSTOMER-PORTAL-DESIGN",
      "CLOUD-DEVOPS-PLAN",
      "PORTAL-LICENSE-DESIGN",
      "QUICKBOOKS-INTEGRATION",
      "SYSTEM-DESIGN-S3-PROOF-IMAGES",
      "MARKET-RESEARCH",
      "TASK-DIVISION",
      "DEFECT-FIX-TRACKER",
    ]) {
      expect(existsSync(join(root, "docs", `${hostedDoc}.md`)), hostedDoc).toBe(false);
    }
    expect(read("docs/HOSTED-BOUNDARY.md")).toContain("not part of this source tree");
    // Only the contracts the desktop client imports may ship; the hosted
    // service's admin, billing and account types stay in its own repository.
    const sharedTypes = read("shared/types/index.ts");
    for (const internal of ["Admin", "stripe", "Checkout", "CreditPack", "PortalLogin", "professional_plus"]) {
      expect(sharedTypes, internal).not.toContain(internal);
    }
    expect(read("docs/LAUNCH-CHECKLIST.md")).not.toContain("Part B");
  });

  it("excludes private AI workspaces and stale internal reports from source exports", () => {
    const attributes = read(".gitattributes");

    for (const excludedPath of [
      ".claude/",
      "docs/archive/",
      "docs/ADR-001-TUI-vs-GUI.md",
      "docs/AUDIT-2026-04-22.md",
      "docs/PROJECT-REVIEW-REPORT.md",
      '"Design System Inspired by Claude.md"',
    ]) {
      expect(attributes).toContain(`${excludedPath} export-ignore`);
    }

    for (const exportedGuide of ["README.md", "AGENTS.md", "CLAUDE.md"]) {
      expect(read(exportedGuide), exportedGuide).not.toMatch(/archive\/.*Historical docs/);
    }
  });

  it("declares Apache-2.0 consistently and preserves contributor attribution", () => {
    const packageJson = JSON.parse(read("package.json")) as { license?: string };
    const cargo = read("src-tauri/Cargo.toml");

    expect(packageJson.license).toBe("Apache-2.0");
    expect(cargo).toContain('license = "Apache-2.0"');
    expect(read("NOTICE")).toContain("James Sesler");
  });

  it("documents the intentionally retained Tauri identifier accurately", () => {
    const config = JSON.parse(read("src-tauri/tauri.conf.json")) as { identifier: string };
    const developerGuide = read("DEV-GUIDE.md");

    expect(config.identifier).toBe("com.huginnindustries.bobbinboss");
    expect(developerGuide).toContain(`Tauri app identifier is \`${config.identifier}\``);
    expect(developerGuide).not.toContain("com.huginnindustries.shop-tools");
  });

  it("keeps release automation on the pinned package manager and public product name", () => {
    const packageJson = JSON.parse(read("package.json")) as { packageManager: string };
    const pnpmMajor = packageJson.packageManager.split("@")[1].split(".")[0];
    const ciWorkflow = read(".github/workflows/ci.yml");
    const releaseWorkflow = read(".github/workflows/release.yml");

    expect(read("README.md")).toContain(`[pnpm](https://pnpm.io/) ${pnpmMajor}`);
    for (const workflow of [ciWorkflow, releaseWorkflow]) {
      // Actions are pinned by commit SHA with the tag in a trailing comment.
      expect(workflow).toMatch(/uses: pnpm\/action-setup@[0-9a-f]{40} # v\d+(\.\d+)*/);
      expect(workflow).not.toMatch(/uses: [^\s@]+@(?![0-9a-f]{40}\b)/);
      expect(workflow).not.toContain("version: 9");
      expect(workflow).not.toContain("version: 11");
    }
    expect(releaseWorkflow).toContain('releaseName: "Aimbroidery ${{ github.ref_name }}"');
    expect(releaseWorkflow).toContain("${{ github.repository }}");
    expect(releaseWorkflow).toContain("max-parallel: 1");
    expect(releaseWorkflow).not.toContain("TheAmericanMaker/BobbinBoss-Embroidery-Shop-Tools");
    expect(read("DEV-GUIDE.md")).not.toContain("**disabled in `tauri.conf.json`**");
  });

  it("keeps signed updater configuration and runtime permissions aligned", () => {
    const tauriConfig = JSON.parse(read("src-tauri/tauri.conf.json")) as {
      bundle: { createUpdaterArtifacts: boolean; resources: Record<string, string> };
      plugins: { updater: { endpoints: string[]; pubkey: string } };
    };
    const capabilities = read("src-tauri/capabilities/default.json");
    const rustEntry = read("src-tauri/src/lib.rs");

    expect(tauriConfig.bundle.createUpdaterArtifacts).toBe(true);
    expect(tauriConfig.bundle.resources).toEqual({
      "../LICENSE": "LICENSE",
      "../NOTICE": "NOTICE",
      "THIRD-PARTY-NOTICES.txt": "THIRD-PARTY-NOTICES.txt",
    });
    expect(tauriConfig.plugins.updater.endpoints).toEqual([
      "https://github.com/TheAmericanMaker/Aimbroidery/releases/latest/download/latest.json",
    ]);
    expect(tauriConfig.plugins.updater.pubkey.length).toBeGreaterThan(100);
    expect(capabilities).toContain('"updater:default"');
    expect(capabilities).toContain('"process:allow-restart"');
    expect(rustEntry).toContain("tauri_plugin_updater::Builder::new().build()");
    expect(rustEntry).toContain("tauri_plugin_process::init()");
  });

  it("bundles reproducible third-party notices without empty native-signing variables", () => {
    const notices = read("src-tauri/THIRD-PARTY-NOTICES.txt");
    const releaseWorkflow = read(".github/workflows/release.yml");

    // Check that key components are listed with some version; exact versions
    // are enforced by notices:check against the lockfiles, so Dependabot bumps
    // don't need to edit this test.
    for (const component of ["dompurify", "react", "tauri", "aws-sdk-s3"]) {
      expect(notices).toMatch(new RegExp(`^${component} \\d+\\.\\d+\\.\\d+ `, "m"));
    }
    expect(notices).not.toContain("/home/");
    expect(releaseWorkflow).toContain("run: pnpm notices:check");
    const noticeGenerator = read("tools/generate-third-party-notices.py");
    expect(noticeGenerator).toContain(
      '["cmd.exe", "/d", "/s", "/c", "pnpm", *args]',
    );
    expect(noticeGenerator).toContain('encoding="utf-8"');
    expect(noticeGenerator).toContain("tempfile.TemporaryDirectory()");
    expect(noticeGenerator).not.toContain("NamedTemporaryFile");
    expect(releaseWorkflow).not.toContain("WINDOWS_CERTIFICATE:");
    expect(releaseWorkflow).not.toContain("APPLE_CERTIFICATE:");
  });

  it("uses the canonical public repository in exported metadata and community links", () => {
    const packageJson = JSON.parse(read("package.json")) as { repository: { url: string } };
    const issueConfig = read(".github/ISSUE_TEMPLATE/config.yml");

    expect(packageJson.repository.url).toBe("https://github.com/TheAmericanMaker/Aimbroidery.git");
    expect(issueConfig).toContain("https://github.com/TheAmericanMaker/Aimbroidery/security/advisories/new");
    expect(issueConfig).toContain("https://github.com/TheAmericanMaker/Aimbroidery/discussions");
    expect(`${issueConfig}\n${read("AGENTS.md")}\n${read("CLAUDE.md")}`).not.toContain(
      "TheAmericanMaker/BobbinBoss-Embroidery-Shop-Tools",
    );
  });

  it("does not publish unverified Aimbroidery-domain contact addresses", () => {
    const privateReportingDocs = `${read("SECURITY.md")}\n${read("CODE_OF_CONDUCT.md")}`;

    expect(privateReportingDocs).not.toContain("@aimbroidery.com");
    expect(privateReportingDocs).toContain("GitHub Private Vulnerability Reporting");
  });

  it("keeps relative Markdown links resolvable", () => {
    const brokenLinks: string[] = [];
    const linkPattern = /(?<!!)\[[^\]]*\]\(([^)]+)\)/g;

    for (const file of walkMarkdown(root)) {
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(linkPattern)) {
        const target = match[1].trim().split(/\s+/)[0].replace(/^<|>$/g, "");
        if (!target || /^(?:https?:|mailto:|#)/.test(target)) continue;
        const path = decodeURIComponent(target.split("#", 1)[0]);
        if (path && !existsSync(resolve(dirname(file), path))) {
          brokenLinks.push(`${file.slice(root.length + 1)} -> ${target}`);
        }
      }
    }

    expect(brokenLinks).toEqual([]);
  });

  it("maps every exported active document in repository governance", () => {
    const excluded = new Set([
      "ADR-001-TUI-vs-GUI.md",
      "AUDIT-2026-04-22.md",
      "PROJECT-REVIEW-REPORT.md",
    ]);
    const activeDocs = readdirSync(join(root, "docs"), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md") && !excluded.has(entry.name))
      .map((entry) => `docs/${entry.name}`);

    for (const governanceFile of ["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md"]) {
      const governance = read(governanceFile);
      const missing = activeDocs.filter((document) => !governance.includes(document));
      expect(missing, governanceFile).toEqual([]);
      expect(governance, governanceFile).not.toContain("`docs/archive/`");
    }
  });
});
