import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    // Route tests call handlers directly; none of them has Redis for the limiter.
    env: { RATE_LIMIT_DISABLED: "true" },
    // Suites that opt into jsdom need a non-opaque origin for localStorage.
    environmentOptions: {
      jsdom: { url: "http://localhost" },
    },
    // Testing Library's async-query timeout; see the file for why.
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "scripts/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "html", "lcov"],
      reportsDirectory: "./coverage",
      exclude: ["src/**/*.d.ts", "src/**/*.test.ts", "src/**/*.test.tsx"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
