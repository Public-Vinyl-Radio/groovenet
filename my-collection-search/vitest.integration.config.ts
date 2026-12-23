import { defineConfig } from "vitest/config";
import path from "path";
import { integrationGlob, notInSharedRun } from "./vitest.integration.shared";

// Every database integration test, found by glob (#1636). Run it with `just db-test`,
// which starts a throwaway migrated Postgres and sets DATABASE_URL and RUN_DB_TESTS=1.
// Each test file gets its own database, cloned from the migrated one (see the
// global setup), so files run in parallel without seeing each other's rows.
export default defineConfig({
  test: {
    name: "integration",
    environment: "node",
    env: { RATE_LIMIT_DISABLED: "true" },
    include: [integrationGlob],
    exclude: ["**/node_modules/**", ...notInSharedRun],
    globalSetup: ["./src/test/integrationGlobalSetup.ts"],
    setupFiles: ["./src/test/integrationSetup.ts"],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // CI uploads this under the `webapp` flag, so real SQL counts towards patch coverage.
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      reportsDirectory: "./coverage/integration",
      exclude: ["src/**/*.d.ts", "src/**/*.test.ts", "src/**/*.test.tsx"],
    },
  },
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
});
