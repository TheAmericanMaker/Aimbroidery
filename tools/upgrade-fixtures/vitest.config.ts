import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Separate config so fixture generation never runs as part of `pnpm test`.
export default defineConfig({
  root: resolve(__dirname, "../.."),
  test: {
    globals: true,
    environment: "node",
    include: ["tools/upgrade-fixtures/generate.fixture.ts"],
    testTimeout: 120_000,
    fileParallelism: false,
  },
});
