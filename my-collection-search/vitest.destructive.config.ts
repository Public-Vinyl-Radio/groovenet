import { defineConfig } from "vitest/config";
import path from "path";
import { destructive } from "./vitest.integration.shared";

// The suites that roll the schema back and migrate it up again (#1636). They run
// alone, in sequence, against the migrated database itself (not a clone): that is
// the schema they take apart. `just db-destructive-test` starts the database.
export default defineConfig({
  test: {
    name: "destructive",
    environment: "node",
    env: { RATE_LIMIT_DISABLED: "true" },
    include: Object.keys(destructive),
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
});
