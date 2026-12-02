import { defineConfig } from "vitest/config";

export default defineConfig({
  // tests/integration needs PostgreSQL: run with `pnpm test:integration` (CI job `integration`)
  test: { include: ["tests/**/*.test.ts", "packages/*/test/**/*.test.ts"], exclude: ["tests/integration/**", "**/node_modules/**"] },
});
