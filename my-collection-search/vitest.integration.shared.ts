// Which `*.integration.test.ts` files belong to which run (#1636). A new file needs
// nothing here: the glob finds it and `just db-test` runs it. Only a file that must
// NOT share the common run is listed, with the reason. scripts/integration-glob.test.ts
// fails when a file is neither picked up by the glob nor listed here.
export const integrationGlob = "src/**/*.integration.test.ts";

/**
 * These roll the schema back and migrate it up again, so they cannot share a
 * database with anything running beside them. `vitest.destructive.config.ts` runs
 * them alone, one file at a time, after the shared run.
 */
export const destructive: Record<string, string> = {
  "src/server/repositories/__tests__/trackRatings.integration.test.ts":
    "rolls back to before track_ratings and migrates up again (#1283)",
  "src/server/repositories/__tests__/playlistOwners.integration.test.ts":
    "rolls back to before playlists.owner_id and migrates up again (#1284)",
};

/** Different infrastructure and their own gate: `npm run test:redis`. */
export const redis: Record<string, string> = {
  "src/server/services/__tests__/redisJobService.integration.test.ts":
    "needs Redis (RUN_REDIS_TESTS)",
  "src/server/services/__tests__/ingestMetricsService.integration.test.ts":
    "needs Redis (RUN_REDIS_TESTS)",
  "src/server/services/__tests__/embeddingQueueService.integration.test.ts":
    "needs Redis (RUN_REDIS_TESTS)",
};

export const notInSharedRun = [...Object.keys(destructive), ...Object.keys(redis)];
