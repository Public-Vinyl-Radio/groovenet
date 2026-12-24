/**
 * Banner notifications against a real Postgres (#1577): targets upsert
 * idempotently and move between devices, revoked devices drop out, dedupe keys
 * hold only while a row waits, retries back off and give up, and — the point
 * of the outbox — two drainers running at once (both blue/green colours,
 * #1477) send each row exactly once, thanks to FOR UPDATE SKIP LOCKED.
 * Run with `just db-test notifications`; CI runs it too. Nothing reaches Apple:
 * the notifiers here are fakes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import type { PushOutcome } from "@/server/push/apnsClient";
import { NotificationDrainer } from "@/server/notifications/notificationService";
import type { BannerMessage, Notifier } from "@/server/notifications/notifier";
import { albumForTrack, alreadyQueued, profileForLibrary } from "@/server/notifications/triggers";
import { enqueueNotification } from "@/server/notifications/notificationService";
import { notificationRepository as repo } from "../notificationRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

const NAME = "notify1577-test";
let userId = "";
let deviceA = "";
let deviceB = "";
const hex = (c: string) => c.repeat(64);

/** Records every send; answers from `outcome` after `delayMs`, so claims overlap. */
function fakeNotifier(delayMs = 0, outcome: (address: string) => PushOutcome = () => "sent") {
  const sent: string[] = [];
  const notifier: Notifier & { sent: string[] } = {
    channel: "apns",
    sent,
    async send(address: string, message: BannerMessage) {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      const result = outcome(address);
      if (result === "sent") sent.push(message.id);
      return {
        outcome: result,
        ...(result === "failed" ? { reason: "403 InvalidProviderToken" } : {}),
      };
    },
    close() {},
  };
  return notifier;
}

const drainer = (notifier: Notifier, batch = 5) =>
  new NotificationDrainer({ notifiers: [notifier], batch, draining: () => false });

async function enqueueMany(n: number, prefix: string) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const { id } = await repo.enqueue({
      userId,
      category: "test",
      title: `${prefix} ${i}`,
      body: "hello",
    });
    ids.push(id);
  }
  return ids;
}

async function cleanup() {
  await dbQuery("DELETE FROM users WHERE name = $1", [NAME]);
}

beforeAll(async () => {
  if (!enabled) return;
  await cleanup();
  const user = await dbQuery<{ id: string }>("INSERT INTO users (name) VALUES ($1) RETURNING id", [
    NAME,
  ]);
  userId = user.rows[0].id;
  const token = (name: string) =>
    dbQuery<{ id: string }>(
      `INSERT INTO api_tokens (user_id, name, scope, token_hash) VALUES ($1, $2, 'write', $3) RETURNING id`,
      [userId, name, `notify1577-${name}-${Date.now()}`],
    );
  deviceA = (await token("a")).rows[0].id;
  deviceB = (await token("b")).rows[0].id;
});

beforeEach(async () => {
  if (!enabled) return;
  await dbQuery("DELETE FROM notifications WHERE user_id = $1", [userId]);
  await dbQuery("DELETE FROM notification_targets WHERE user_id = $1", [userId]);
  await dbQuery("DELETE FROM notification_preferences WHERE user_id = $1", [userId]);
  await dbQuery("UPDATE api_tokens SET revoked_at = NULL WHERE user_id = $1", [userId]);
});

afterAll(async () => {
  if (!enabled) return;
  await cleanup();
  await dbPool.end();
});

const target = (device: string, address: string) => ({
  apiTokenId: device,
  userId,
  channel: "apns" as const,
  address,
});

describe("notification targets", () => {
  dbTest("upserts idempotently, moves between devices and skips revoked ones", async () => {
    const results = await Promise.all(
      [1, 2, 3].map(() => repo.registerTarget(target(deviceA, hex("a")))),
    );
    expect(results.filter((r) => r.changed)).toHaveLength(1);
    expect(await repo.registerTarget(target(deviceA, hex("a")))).toEqual({ changed: false });
    expect(await repo.countTargets(userId)).toBe(1);

    // The same address reported by another device moves there.
    expect(await repo.registerTarget(target(deviceB, hex("a")))).toEqual({ changed: true });
    expect(await repo.removeTargets(deviceA)).toBe(0);
    await repo.registerTarget(target(deviceA, hex("b")));
    expect(await repo.countTargets(userId)).toBe(2);

    await dbQuery("UPDATE api_tokens SET revoked_at = now() WHERE id = $1", [deviceB]);
    expect(await repo.countTargets(userId)).toBe(1);
    expect(await repo.removeTargets(deviceA, hex("b"))).toBe(1);
    expect(await repo.countTargets(userId)).toBe(0);
  });

  dbTest(
    "keep the environment the app reports, and learn one that was unknown (#1610)",
    async () => {
      const env = async () =>
        (
          await dbQuery<{ environment: string | null }>(
            "SELECT environment FROM notification_targets WHERE address = $1",
            [hex("a")],
          )
        ).rows[0].environment;
      await repo.registerTarget(target(deviceA, hex("a")));
      expect(await env()).toBeNull();
      await repo.setTargetEnvironment(hex("a"), "production");
      expect(await env()).toBe("production");
      // An older build reports none: what was learned stays, and nothing changed.
      expect(await repo.registerTarget(target(deviceA, hex("a")))).toEqual({ changed: false });
      expect(await env()).toBe("production");
      // The app reporting another environment (a reinstall) replaces it.
      expect(
        await repo.registerTarget({ ...target(deviceA, hex("a")), environment: "sandbox" }),
      ).toEqual({ changed: true });
      expect(await env()).toBe("sandbox");
      expect(
        await repo.registerTarget({ ...target(deviceA, hex("a")), environment: "sandbox" }),
      ).toEqual({ changed: false });
      expect(
        await dbQuery("SELECT 1 FROM notification_targets WHERE environment = 'sandbox'"),
      ).toHaveProperty("rowCount", 1);
      await expect(
        dbQuery("UPDATE notification_targets SET environment = 'staging' WHERE address = $1", [
          hex("a"),
        ]),
      ).rejects.toThrow();
    },
  );

  dbTest("go with the household token they paired with", async () => {
    const extra = await dbQuery<{ id: string }>(
      `INSERT INTO api_tokens (user_id, name, scope, token_hash) VALUES ($1, 'c', 'write', $2) RETURNING id`,
      [userId, `notify1577-c-${Date.now()}`],
    );
    await repo.registerTarget(target(extra.rows[0].id, hex("c")));
    await dbQuery("DELETE FROM api_tokens WHERE id = $1", [extra.rows[0].id]);
    expect(await repo.countTargets(userId)).toBe(0);
  });
});

describe("preferences (#1579)", () => {
  dbTest("start empty, upsert idempotently and cascade with the profile", async () => {
    expect(await repo.getPreferences(userId)).toEqual({});
    await repo.setPreferences(userId, [{ category: "download_failed", enabled: false }]);
    await repo.setPreferences(userId, [
      { category: "download_failed", enabled: false },
      { category: "wantlist_price", enabled: true },
    ]);
    expect(await repo.getPreferences(userId)).toEqual({
      download_failed: false,
      wantlist_price: true,
    });
    await repo.setPreferences(userId, [{ category: "download_failed", enabled: true }]);
    expect((await repo.getPreferences(userId)).download_failed).toBe(true);
  });

  dbTest("enqueueNotification creates no row for a category that is off", async () => {
    await repo.setPreferences(userId, [{ category: "download_failed", enabled: false }]);
    const input = { userId, title: "T", body: "B" };
    expect(await enqueueNotification({ ...input, category: "download_failed" })).toMatchObject({
      created: false,
      skipped: true,
    });
    expect((await enqueueNotification({ ...input, category: "wantlist_price" })).created).toBe(
      true,
    );
    const { rows } = await dbQuery("SELECT category FROM notifications WHERE user_id = $1", [
      userId,
    ]);
    expect(rows).toEqual([{ category: "wantlist_price" }]);
  });
});

describe("the outbox", () => {
  dbTest("dedupes only while a row waits", async () => {
    const input = { userId, category: "test", title: "T", body: "B", dedupeKey: "job-1" };
    const first = await repo.enqueue(input);
    expect(first.created).toBe(true);
    expect(await repo.enqueue(input)).toEqual({ id: first.id, created: false });
    // Without a key there is no dedupe.
    const { dedupeKey: _key, ...plain } = input;
    expect((await repo.enqueue(plain)).created).toBe(true);
    expect((await repo.enqueue(plain)).created).toBe(true);

    // Once sent, the key is free again.
    await repo.registerTarget(target(deviceA, hex("a")));
    await drainer(fakeNotifier()).drainOnce();
    const again = await repo.enqueue(input);
    expect(again.created).toBe(true);
    expect(again.id).not.toBe(first.id);
  });

  dbTest("retries with backoff, drops dead targets and gives up with none", async () => {
    await repo.registerTarget(target(deviceA, hex("a")));
    await repo.registerTarget(target(deviceB, hex("b")));
    const [id] = await enqueueMany(1, "retry");
    // A is gone for good, B fails this time.
    await drainer(fakeNotifier(0, (a) => (a === hex("a") ? "drop" : "failed"))).drainOnce();
    const { rows } = await dbQuery<{
      attempts: number;
      sent_at: Date | null;
      failed_at: Date | null;
      wait: number;
      last_error: string;
    }>(
      `SELECT attempts, sent_at, failed_at, last_error,
              EXTRACT(EPOCH FROM next_attempt_at - now())::int AS wait
         FROM notifications WHERE id = $1`,
      [id],
    );
    expect(rows[0]).toMatchObject({ attempts: 1, sent_at: null, failed_at: null });
    expect(rows[0].wait).toBeGreaterThan(20);
    expect(rows[0].last_error).not.toContain(hex("b"));
    expect(await repo.countTargets(userId)).toBe(1);

    // Not due yet: a second pass leaves it alone.
    const notifier = fakeNotifier();
    await drainer(notifier).drainOnce();
    expect(notifier.sent).toEqual([]);

    // Due, and B is gone too: nothing left to send to, so it is given up on.
    await repo.removeTargets(deviceB);
    await dbQuery("UPDATE notifications SET next_attempt_at = now() WHERE id = $1", [id]);
    await drainer(notifier).drainOnce();
    const done = await dbQuery<{ failed_at: Date | null; last_error: string }>(
      "SELECT failed_at, last_error FROM notifications WHERE id = $1",
      [id],
    );
    expect(done.rows[0].failed_at).not.toBeNull();
    expect(done.rows[0].last_error).toBe("No notification targets");
  });

  dbTest("a drainer skips rows another one holds", async () => {
    await repo.registerTarget(target(deviceA, hex("a")));
    const ids = await enqueueMany(4, "held");
    // Drainer one claims a batch of 2 and stalls on its first send.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slowSent: string[] = [];
    const slow: Notifier = {
      channel: "apns",
      async send(_address, message) {
        await gate;
        slowSent.push(message.id);
        return { outcome: "sent" };
      },
      close() {},
    };
    const holding = repo.drain(2, async (row, targets) => {
      await slow.send(targets[0].address, {
        id: row.id,
        category: row.category,
        title: row.title,
        body: row.body,
        deepLink: row.deep_link,
      });
      return { outcome: "sent", dropTargetIds: [] };
    });
    // Let drainer one take its locks before drainer two looks.
    await new Promise((r) => setTimeout(r, 100));
    const fast = fakeNotifier();
    await drainer(fast, 10).drainOnce();
    release();
    await holding;

    expect(fast.sent).toHaveLength(2);
    expect(slowSent).toHaveLength(2);
    expect(new Set([...fast.sent, ...slowSent])).toEqual(new Set(ids));
  });

  dbTest("two drainers at once send every row exactly once", async () => {
    await repo.registerTarget(target(deviceA, hex("a")));
    const ids = await enqueueMany(40, "race");
    const blue = fakeNotifier(5);
    const green = fakeNotifier(5);
    await Promise.all([drainer(blue).drainOnce(), drainer(green).drainOnce()]);

    const all = [...blue.sent, ...green.sent];
    expect(all).toHaveLength(ids.length);
    expect(new Set(all)).toEqual(new Set(ids));
    const { rows } = await dbQuery<{ n: number }>(
      "SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND sent_at IS NULL",
      [userId],
    );
    expect(rows[0].n).toBe(0);
    console.info(`[notifications-test] blue sent ${blue.sent.length}, green ${green.sent.length}`);
  });
});

describe("trigger lookups (#1578)", () => {
  const USERNAME = "notify1578-library";
  let friendId = 0;
  let albumId = 0;

  beforeAll(async () => {
    if (!enabled) return;
    await dbQuery("DELETE FROM tracks WHERE username = $1", [USERNAME]);
    await dbQuery("DELETE FROM albums WHERE release_id = 'notify1578'");
    await dbQuery("DELETE FROM friends WHERE username = $1", [USERNAME]);
    await dbQuery("UPDATE users SET discogs_username = $2 WHERE id = $1", [userId, USERNAME]);
    friendId = (
      await dbQuery<{ id: number }>("INSERT INTO friends (username) VALUES ($1) RETURNING id", [
        USERNAME,
      ])
    ).rows[0].id;
    albumId = (
      await dbQuery<{ id: number }>(
        `INSERT INTO albums (release_id, friend_id, title, artist, ownership)
         VALUES ('notify1578', $1, 'Blue Lines', 'Massive Attack', 'owned') RETURNING id`,
        [friendId],
      )
    ).rows[0].id;
    await dbQuery(
      `INSERT INTO tracks (track_id, username, friend_id, title, artist, release_id)
       VALUES ('notify1578-t', $1, $2, 'Safe From Harm', 'Massive Attack', 'notify1578')`,
      [USERNAME, friendId],
    );
  });

  afterAll(async () => {
    if (!enabled) return;
    await dbQuery("DELETE FROM tracks WHERE username = $1", [USERNAME]);
    await dbQuery("DELETE FROM albums WHERE release_id = 'notify1578'");
    await dbQuery("DELETE FROM friends WHERE username = $1", [USERNAME]);
  });

  dbTest("a library goes to the profile with its Discogs username", async () => {
    expect(await profileForLibrary(friendId)).toBe(userId);
  });

  dbTest("finds the album of a track, scoped to its library", async () => {
    expect(await albumForTrack("notify1578-t", friendId)).toMatchObject({
      id: albumId,
      release_id: "notify1578",
      title: "Blue Lines",
    });
    expect(await albumForTrack("notify1578-t", friendId + 1000)).toBeNull();
  });

  dbTest("remembers a key after its row was sent, within a window or forever", async () => {
    expect(await alreadyQueued(userId, "k-1578", null)).toBe(false);
    const { id } = await repo.enqueue({
      userId,
      category: "test",
      title: "T",
      body: "B",
      dedupeKey: "k-1578",
    });
    await dbQuery("UPDATE notifications SET sent_at = now() WHERE id = $1", [id]);
    expect(await alreadyQueued(userId, "k-1578", null)).toBe(true);
    expect(await alreadyQueued(userId, "k-1578", 6)).toBe(true);
    await dbQuery(
      "UPDATE notifications SET created_at = now() - interval '7 hours' WHERE id = $1",
      [id],
    );
    expect(await alreadyQueued(userId, "k-1578", 6)).toBe(false);
    expect(await alreadyQueued(userId, "k-1578", null)).toBe(true);
  });
});

describe("delivery status (#1616)", () => {
  dbTest("counts targets and notifications and keeps Apple's reason", async () => {
    await repo.registerTarget({ ...target(deviceA, hex("a")), environment: "production" });
    await repo.registerTarget(target(deviceB, hex("b")));
    const [retrying] = await enqueueMany(1, "status");
    await drainer(fakeNotifier(0, () => "failed")).drainOnce();
    const status = await repo.status(7, 3);
    expect(status.targets).toMatchObject({ production: 1, unknown: 1 });
    expect(status.targets.total).toBe(
      status.targets.production + status.targets.sandbox + status.targets.unknown,
    );
    expect(status.notifications.retrying).toBeGreaterThanOrEqual(1);
    const row = status.recent.find((r) => r.id === retrying);
    expect(row).toMatchObject({ state: "retrying", attempts: 1 });
    expect(row?.last_error).toBe("2 target(s) failed: 403 InvalidProviderToken ×2");
    expect(JSON.stringify(status)).not.toContain(hex("a"));
    expect(status.recent.length).toBeLessThanOrEqual(3);
  });
});
