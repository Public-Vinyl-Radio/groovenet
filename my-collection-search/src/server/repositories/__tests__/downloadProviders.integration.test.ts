/**
 * The provider registry against a real Postgres (#1676): a heartbeat creates a row and
 * later ones refresh it while keeping the app's own columns, the id CHECK holds, and an
 * API token may carry the `provider` scope. Run with `just db-test downloadProviders`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { downloadProviderRepository as repo } from "../downloadProviderRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);
const ID = "reg1676-test";

const heartbeat = (version: string, state: string) => ({
  id: ID,
  name: "Test",
  version,
  kind: "fetch",
  contract: 1,
  manifest: { id: ID, version },
  health: { state },
});

async function cleanup() {
  await dbQuery("DELETE FROM download_providers WHERE id = $1", [ID]);
  await dbQuery("DELETE FROM users WHERE name = 'reg1676-test'");
}

beforeAll(cleanup);
afterAll(async () => {
  if (!enabled) return;
  await cleanup();
  await dbPool.end();
});

describe("download provider registry", () => {
  dbTest("a later heartbeat refreshes what the provider says and keeps enabled", async () => {
    const first = await repo.upsertHeartbeat(heartbeat("1.0.0", "ok"));
    expect(first).toMatchObject({ id: ID, version: "1.0.0", enabled: true });

    await dbQuery("UPDATE download_providers SET enabled = false WHERE id = $1", [ID]);
    const second = await repo.upsertHeartbeat(heartbeat("1.1.0", "degraded"));
    expect(second).toMatchObject({
      version: "1.1.0",
      health: { state: "degraded" },
      enabled: false,
    });
    expect(new Date(second.first_seen_at).getTime()).toBe(new Date(first.first_seen_at).getTime());
    expect(new Date(second.last_heartbeat_at).getTime()).toBeGreaterThanOrEqual(
      new Date(first.last_heartbeat_at).getTime(),
    );

    expect((await repo.get(ID))?.manifest).toEqual({ id: ID, version: "1.1.0" });
    expect((await repo.list()).some((row) => row.id === ID)).toBe(true);
  });

  dbTest("refuses an id that could not be a queue suffix", async () => {
    await expect(repo.upsertHeartbeat({ ...heartbeat("1", "ok"), id: "Bad Id" })).rejects.toThrow();
  });

  dbTest("lets an API token carry the provider scope, and nothing else new", async () => {
    const user = await dbQuery<{ id: string }>(
      "INSERT INTO users (name) VALUES ('reg1676-test') RETURNING id",
    );
    const insert = (scope: string) =>
      dbQuery(
        "INSERT INTO api_tokens (user_id, name, scope, token_hash) VALUES ($1, 't', $2, $3)",
        [user.rows[0].id, scope, `reg1676-${scope}-${Date.now()}`],
      );
    await expect(insert("provider")).resolves.toBeDefined();
    await expect(insert("admin")).rejects.toThrow();
  });
});
