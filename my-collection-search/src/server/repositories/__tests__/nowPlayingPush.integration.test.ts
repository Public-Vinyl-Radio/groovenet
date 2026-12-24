/**
 * Lock-screen push tokens and the sender lease against a real Postgres (#1550):
 * repeated registrations are no-ops, a new token replaces its slot's old one,
 * a token moves slot, ended sessions are skipped until re-registered, revoked
 * devices drop out, and two "colours" racing for the lease get one owner.
 * Run with `just db-test nowPlayingPush`; CI runs it too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { nowPlayingPushRepository as repo } from "../nowPlayingPushRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

// Names no real profile or player uses, so a shared database is safe.
const PLAYER = "push1550-test";
let userId = "";
let deviceA = "";
let deviceB = "";

const hex = (c: string) => c.repeat(64);
const session = (device: string, token: string) => ({
  apiTokenId: device,
  userId,
  kind: "session" as const,
  token,
  playerId: PLAYER,
  sessionId: `player-${PLAYER}`,
  serverUrl: "https://groovenet.example.ts.net",
});

async function cleanup() {
  await dbQuery("DELETE FROM users WHERE name = 'push1550-test'");
  await dbQuery("DELETE FROM now_playing_push_lease WHERE owner LIKE 'push1550-%'");
}

beforeAll(async () => {
  if (!enabled) return;
  await cleanup();
  const user = await dbQuery<{ id: string }>(
    "INSERT INTO users (name) VALUES ('push1550-test') RETURNING id",
  );
  userId = user.rows[0].id;
  const token = (name: string) =>
    dbQuery<{ id: string }>(
      `INSERT INTO api_tokens (user_id, name, scope, token_hash) VALUES ($1, $2, 'write', $3) RETURNING id`,
      [userId, name, `push1550-${name}-${Date.now()}`],
    );
  deviceA = (await token("a")).rows[0].id;
  deviceB = (await token("b")).rows[0].id;
});

afterAll(async () => {
  if (!enabled) return;
  await cleanup();
  await dbPool.end();
});

describe("now-playing push tokens", () => {
  dbTest("registers idempotently and replaces a slot's token", async () => {
    // The extension reports the same token several times at once.
    const results = await Promise.allSettled(
      [1, 2, 3].map(() => repo.register(session(deviceA, hex("a")))),
    );
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await repo.register(session(deviceA, hex("a")))).toEqual({ changed: false });
    expect((await repo.liveSessions(PLAYER)).map((r) => r.token)).toEqual([hex("a")]);

    // A new token for the same session replaces the old one.
    expect(await repo.register(session(deviceA, hex("b")))).toEqual({ changed: true });
    expect((await repo.liveSessions(PLAYER)).map((r) => r.token)).toEqual([hex("b")]);

    // The same token reported by another device moves there.
    await repo.register(session(deviceB, hex("b")));
    const rows = await repo.liveSessions(PLAYER);
    expect(rows.map((r) => r.api_token_id)).toEqual([deviceB]);
  });

  dbTest("keeps the environment the app reports, and learns an unknown one (#1610)", async () => {
    const env = async () =>
      (await repo.liveSessions(PLAYER)).find((r) => r.api_token_id === deviceA)?.environment;
    await repo.register(session(deviceA, hex("1")));
    expect(await env()).toBeNull();
    await repo.setEnvironment(hex("1"), "production");
    expect(await env()).toBe("production");
    // An older build re-reports the same token with none: what was learned stays.
    await repo.register({ ...session(deviceA, hex("1")), serverUrl: "https://other.example" });
    expect(await env()).toBe("production");
    // A new token in the slot starts unknown; one reported with an environment keeps it.
    await repo.register(session(deviceA, hex("2")));
    expect(await env()).toBeNull();
    await repo.register({ ...session(deviceA, hex("2")), environment: "sandbox" });
    expect(await env()).toBe("sandbox");
    expect(await repo.register({ ...session(deviceA, hex("2")), environment: "sandbox" })).toEqual({
      changed: false,
    });
    await repo.register({ ...session(deviceA, hex("3")), environment: "production" });
    expect(await env()).toBe("production");
  });

  dbTest("skips ended sessions until the device registers again", async () => {
    await repo.register(session(deviceA, hex("c")));
    expect(await repo.liveSessions(PLAYER)).toHaveLength(2);
    await repo.endSessions(PLAYER);
    expect(await repo.liveSessions(PLAYER)).toHaveLength(0);
    expect(await repo.register(session(deviceA, hex("c")))).toEqual({ changed: true });
    expect((await repo.liveSessions(PLAYER)).map((r) => r.token)).toEqual([hex("c")]);
  });

  dbTest("keeps one start token per device and drops revoked devices", async () => {
    const start = (token: string) => ({
      ...session(deviceA, token),
      kind: "start" as const,
      playerId: null,
      sessionId: null,
    });
    await repo.register(start(hex("d")));
    await repo.register(start(hex("e")));
    const mine = (await repo.startTokens()).filter((r) => r.api_token_id === deviceA);
    expect(mine.map((r) => r.token)).toEqual([hex("e")]);
    await dbQuery("UPDATE api_tokens SET revoked_at = now() WHERE id = $1", [deviceA]);
    expect((await repo.startTokens()).some((r) => r.api_token_id === deviceA)).toBe(false);
    expect(await repo.liveSessions(PLAYER)).toHaveLength(0);
    await dbQuery("UPDATE api_tokens SET revoked_at = NULL WHERE id = $1", [deviceA]);
  });

  dbTest("removes by filter and drops rejected tokens", async () => {
    expect(await repo.remove(deviceA, { kind: "session", playerId: PLAYER })).toBe(1);
    await repo.drop(hex("b"));
    expect(await repo.liveSessions(PLAYER)).toHaveLength(0);
    expect(await repo.remove(deviceA)).toBe(1);
  });

  dbTest("refuses a session token without its player", async () => {
    await expect(
      repo.register({ ...session(deviceA, hex("f")), playerId: null }),
    ).rejects.toThrow();
  });

  dbTest("gives the lease to one colour at a time", async () => {
    const results = await Promise.all([
      repo.acquireLease("push1550-blue", 30),
      repo.acquireLease("push1550-green", 30),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const holder = results[0] ? "push1550-blue" : "push1550-green";
    const other = holder === "push1550-blue" ? "push1550-green" : "push1550-blue";
    expect(await repo.acquireLease(holder, 30)).toBe(true);
    expect(await repo.acquireLease(other, 30)).toBe(false);
    await repo.releaseLease(holder);
    expect(await repo.acquireLease(other, 1)).toBe(true);
    // An expired lease goes to whoever asks next.
    await dbQuery("UPDATE now_playing_push_lease SET expires_at = now() - interval '1 second'");
    expect(await repo.acquireLease(holder, 30)).toBe(true);
    await repo.releaseLease(holder);
  });
});
