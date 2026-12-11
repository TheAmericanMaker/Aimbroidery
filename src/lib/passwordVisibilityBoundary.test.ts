import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("password visibility boundary", () => {
  it("provides an accessible shared show and hide control", () => {
    const component = read("src/components/PasswordInput.tsx");

    expect(component).toContain('aria-label={showPassword ? "Hide password" : "Show password"}');
    expect(component).toContain("aria-pressed={showPassword}");
    expect(component).toContain('type={showPassword ? "text" : "password"}');
  });

  it.each([
    ["src/components/InitialOwnerSetup.tsx", 2],
    ["src/pages/Login.tsx", 1],
    ["src/components/ForcePasswordChange.tsx", 2],
  ])("uses the shared control for every account password field in %s", (path, expectedCount) => {
    const source = read(path);

    expect(source).toContain('import { PasswordInput } from');
    expect(source.match(/<PasswordInput/g)).toHaveLength(expectedCount);
    expect(source).not.toContain('type="password"');
  });
});
