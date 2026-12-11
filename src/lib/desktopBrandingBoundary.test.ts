import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("desktop product metadata", () => {
  it("uses Aimbroidery in native and bundled user-visible descriptions", () => {
    const cargo = read("src-tauri/Cargo.toml");
    const config = JSON.parse(read("src-tauri/tauri.conf.json")) as {
      productName: string;
      identifier: string;
      bundle: {
        publisher: string;
        shortDescription: string;
        longDescription: string;
      };
    };

    expect(cargo).toContain('description = "Aimbroidery — Embroidery shop management software"');
    expect(cargo).not.toMatch(/^description = "shop-tools/im);
    expect(config.productName).toBe("Aimbroidery");
    expect(config.identifier).toBe("com.huginnindustries.bobbinboss");
    expect(config.bundle.publisher).toBe("Huginn Industries");
    expect(config.bundle.shortDescription).toBe("Embroidery shop management software");
    expect(config.bundle.longDescription).toContain("Aimbroidery");
    expect(config.bundle.shortDescription).not.toMatch(/shop-tools/i);
    expect(config.bundle.longDescription).not.toMatch(/shop-tools/i);
  });

  it("keeps the desktop and package versions synchronized for the replacement installer", () => {
    const packageJson = JSON.parse(read("package.json")) as { version: string };
    const config = JSON.parse(read("src-tauri/tauri.conf.json")) as { version: string };
    const cargo = read("src-tauri/Cargo.toml");

    expect(packageJson.version).toBe("1.1.2");
    expect(config.version).toBe(packageJson.version);
    expect(cargo).toContain(`version = "${packageJson.version}"`);
  });

  it("uses Aimbroidery in customer-visible export and diagnostic filenames", () => {
    const exportSources = [
      "src/pages/Reports.tsx",
      "src/pages/DataExport.tsx",
      "src/pages/ProductionAnalytics.tsx",
      "src/components/DebugConsole.tsx",
      "src/lib/backup.ts",
    ].map(read).join("\n");

    expect(exportSources).not.toMatch(/(?:shop-tools|bobbinboss)[_-]/i);
    expect(exportSources).toMatch(/aimbroidery[_-]/i);
  });
});
