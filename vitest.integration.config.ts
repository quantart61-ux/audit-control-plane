import { defineConfig } from "vitest/config";

// PostgreSQL integration tests. They need DATABASE_URL (an admin URL; each file creates and drops
// its own database). Without it they FAIL, they are never skipped.
export default defineConfig({
  test: { include: ["tests/integration/**/*.test.ts"], fileParallelism: false, testTimeout: 30000 },
});
