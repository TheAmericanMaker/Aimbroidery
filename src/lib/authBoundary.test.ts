import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const SRC = join(__dirname, "..");

describe("first-run owner credential boundary", () => {
  it("does not ship a default owner password or automatic default-owner seeding", () => {
    const files = [
      join(SRC, "lib", "auth.ts"),
      join(SRC, "lib", "store.ts"),
      join(SRC, "lib", "repositories", "userRepository.ts"),
      join(SRC, "components", "OnboardingWizard.tsx"),
      join(SRC, "pages", "UserGuide.tsx"),
    ];
    const production = files.map((file) => readFileSync(file, "utf8")).join("\n");

    expect(production).not.toMatch(/DEFAULT_OWNER_PASSWORD/);
    expect(production).not.toMatch(/seedDefaultOwner/);
    expect(production).not.toMatch(/(?:password[^\n]*bobbinboss|bobbinboss[^\n]*password)/i);
  });
});