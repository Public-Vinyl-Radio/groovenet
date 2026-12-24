import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushOutcome } from "@/server/push/apnsClient";
import type {
  ClaimedNotification,
  DeliveryResult,
  NotificationTarget,
} from "@/server/repositories/notificationRepository";
import type { BannerMessage, Notifier, NotifierResult } from "../notifier";

const repo = vi.hoisted(() => ({ enqueue: vi.fn(), drain: vi.fn(), getPreferences: vi.fn() }));
vi.mock("@/server/repositories/notificationRepository", () => ({ notificationRepository: repo }));
vi.mock("@/server/services/drainState", () => ({ isDraining: () => false }));

import {
  DRAIN_BATCH,
  NotificationDrainer,
  bannerDelivery,
  deliver,
  enqueueNotification,
  notificationsEnabled,
  startNotificationDrainer,
} from "../notificationService";

const TOKEN_A = "aa".repeat(32);
const TOKEN_B = "bb".repeat(32);
const row: ClaimedNotification = {
  id: "n1",
  user_id: "u1",
  category: "test",
  title: "Groovenet",
  body: "hello",
  deep_link: "groovenet://settings",
  dedupe_key: null,
  attempts: 0,
};
const targetA: NotificationTarget = {
  id: "t1",
  channel: "apns",
  address: TOKEN_A,
  environment: null,
};
const targetB: NotificationTarget = {
  id: "t2",
  channel: "apns",
  address: TOKEN_B,
  environment: "sandbox",
};

/** A notifier that never reaches Apple: it answers each address from `outcomes`. */
function fakeNotifier(outcomes: Record<string, PushOutcome | NotifierResult | Error> = {}) {
  const sent: Array<{ address: string; message: BannerMessage }> = [];
  const notifier = {
    channel: "apns",
    sent,
    send: vi.fn(async (address: string, message: BannerMessage) => {
      const outcome = outcomes[address] ?? "sent";
      if (outcome instanceof Error) throw outcome;
      const result = typeof outcome === "string" ? { outcome } : outcome;
      if (result.outcome === "sent") sent.push({ address, message });
      return result;
    }),
    close: vi.fn<() => void>(),
  } satisfies Notifier & { sent: typeof sent };
  return notifier;
}
type Deliver = (r: ClaimedNotification, t: NotificationTarget[]) => Promise<DeliveryResult>;
const notifiers = (n: Notifier) => new Map([[n.channel, n]]);

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const apnsEnv = {
  APNS_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  APNS_KEY_ID: "KEY1234567",
  APNS_TEAM_ID: "TEAM456789",
  APNS_TOPIC: "groovenet.DJPlaylist-Mobile",
};
const STARTED_KEY = "__groovenetNotificationDrainer";
const g = globalThis as Record<string, unknown>;

beforeEach(() => {
  vi.resetAllMocks();
  repo.getPreferences.mockResolvedValue({});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  (g[STARTED_KEY] as NotificationDrainer | undefined)?.stop();
  delete g[STARTED_KEY];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("enqueueNotification", () => {
  it("adds a trimmed, clipped row", async () => {
    repo.enqueue.mockResolvedValue({ id: "n1", created: true });
    expect(
      await enqueueNotification({
        userId: "u1",
        category: "download_failed",
        title: `  ${"t".repeat(250)}  `,
        body: " body ",
        deepLink: "  groovenet://albums/1 ",
        dedupeKey: " job-7 ",
      }),
    ).toEqual({ id: "n1", created: true });
    const input = repo.enqueue.mock.calls[0][0];
    expect(input.title).toHaveLength(200);
    expect(input.title.endsWith("…")).toBe(true);
    expect(input).toMatchObject({
      userId: "u1",
      category: "download_failed",
      body: "body",
      deepLink: "groovenet://albums/1",
      dedupeKey: "job-7",
    });
  });

  it("stores blanks as null", async () => {
    repo.enqueue.mockResolvedValue({ id: "n1", created: false });
    await enqueueNotification({
      userId: "u1",
      category: "test",
      title: "T",
      body: "",
      deepLink: "  ",
      dedupeKey: null,
    });
    expect(repo.enqueue.mock.calls[0][0]).toMatchObject({ deepLink: null, dedupeKey: null });
  });

  it("refuses a bad category, an empty title and over-long keys", async () => {
    const base = { userId: "u1", category: "test", title: "T", body: "B" };
    await expect(enqueueNotification({ ...base, category: "Bad Category" })).rejects.toThrow(
      /lower-case slug/,
    );
    await expect(enqueueNotification({ ...base, title: "  " })).rejects.toThrow(/title/);
    await expect(
      enqueueNotification({ ...base, deepLink: `groovenet://${"x".repeat(2048)}` }),
    ).rejects.toThrow(/Deep link/);
    await expect(enqueueNotification({ ...base, dedupeKey: "k".repeat(201) })).rejects.toThrow(
      /Dedupe key/,
    );
    expect(repo.enqueue).not.toHaveBeenCalled();
  });

  it("kicks this process's drainer for a new row only", async () => {
    repo.drain.mockResolvedValue({ claimed: 0, sent: 0, retried: 0, failed: 0 });
    const drainer = startNotificationDrainer(apnsEnv)!;
    const kick = vi.spyOn(drainer, "kick").mockResolvedValue();
    repo.enqueue.mockResolvedValueOnce({ id: "n1", created: true });
    await enqueueNotification({ userId: "u1", category: "test", title: "T", body: "B" });
    repo.enqueue.mockResolvedValueOnce({ id: "n1", created: false });
    await enqueueNotification({ userId: "u1", category: "test", title: "T", body: "B" });
    expect(kick).toHaveBeenCalledTimes(1);
  });
});

describe("enqueueNotification preferences (#1579)", () => {
  const input = { userId: "u1", title: "T", body: "B" };

  it("creates no row for a category the profile has off", async () => {
    repo.getPreferences.mockResolvedValue({ download_failed: false });
    expect(await enqueueNotification({ ...input, category: "download_failed" })).toEqual({
      id: "",
      created: false,
      skipped: true,
    });
    expect(repo.getPreferences).toHaveBeenCalledWith("u1");
    expect(repo.enqueue).not.toHaveBeenCalled();
  });

  it("still queues the other categories, and one never chosen", async () => {
    repo.getPreferences.mockResolvedValue({ download_failed: false });
    repo.enqueue.mockResolvedValue({ id: "n1", created: true });
    await enqueueNotification({ ...input, category: "wantlist_price" });
    await enqueueNotification({ ...input, category: "test" });
    expect(repo.enqueue).toHaveBeenCalledTimes(2);
  });

  it("always sends test, and never a category the registry doesn't know", async () => {
    repo.getPreferences.mockResolvedValue({ test: false, future: true });
    repo.enqueue.mockResolvedValue({ id: "n1", created: true });
    expect((await enqueueNotification({ ...input, category: "test" })).created).toBe(true);
    expect((await enqueueNotification({ ...input, category: "future" })).skipped).toBe(true);
  });
});

describe("bannerDelivery (#1579)", () => {
  it("collapses a download failure on its dedupe key", () => {
    expect(
      bannerDelivery({ category: "download_failed", dedupe_key: "download_failed:42" }),
    ).toEqual({
      collapseId: "download_failed:42",
    });
  });

  it("hashes a key over 64 bytes to a collapse id of at most 64", () => {
    const { collapseId } = bannerDelivery({
      category: "download_failed",
      dedupe_key: `download_failed:${"é".repeat(40)}`,
    });
    expect(collapseId).toMatch(/^[0-9a-f]{64}$/);
  });

  it("leaves other categories uncollapsed, and a missing key alone", () => {
    expect(bannerDelivery({ category: "wantlist_price", dedupe_key: "wantlist_price:1" })).toEqual(
      {},
    );
    expect(bannerDelivery({ category: "download_failed", dedupe_key: null })).toEqual({});
    expect(bannerDelivery({ category: "other", dedupe_key: "k" })).toEqual({});
  });

  it("is passive for test only", () => {
    expect(bannerDelivery({ category: "test", dedupe_key: null })).toEqual({ passive: true });
  });

  it("reaches the notifier from a claimed row", async () => {
    const notifier = fakeNotifier();
    await deliver(
      notifiers(notifier),
      { ...row, category: "download_failed", dedupe_key: "download_failed:7" },
      [targetA],
    );
    expect(notifier.sent[0].message).toMatchObject({ collapseId: "download_failed:7" });
    expect(notifier.sent[0].message.passive).toBeUndefined();
  });
});

describe("deliver", () => {
  it("gives up at once with no targets", async () => {
    expect(await deliver(notifiers(fakeNotifier()), row, [])).toEqual({
      outcome: "give_up",
      dropTargetIds: [],
      error: "No notification targets",
    });
  });

  it("sends to every target with the row's message", async () => {
    const notifier = fakeNotifier();
    expect(await deliver(notifiers(notifier), row, [targetA, targetB])).toEqual({
      outcome: "sent",
      dropTargetIds: [],
    });
    expect(notifier.sent.map((s) => s.address)).toEqual([TOKEN_A, TOKEN_B]);
    expect(notifier.sent[0].message).toEqual({
      id: "n1",
      category: "test",
      title: "Groovenet",
      body: "hello",
      deepLink: "groovenet://settings",
      passive: true,
    });
  });

  it("counts as sent when one target took it, dropping a dead one", async () => {
    const notifier = fakeNotifier({ [TOKEN_A]: "drop" });
    expect(await deliver(notifiers(notifier), row, [targetA, targetB])).toEqual({
      outcome: "sent",
      dropTargetIds: ["t1"],
    });
  });

  it("retries when a target failed and none took it", async () => {
    const notifier = fakeNotifier({ [TOKEN_A]: "drop", [TOKEN_B]: "failed" });
    expect(await deliver(notifiers(notifier), row, [targetA, targetB])).toEqual({
      outcome: "retry",
      dropTargetIds: ["t1"],
      error: "1 target(s) failed: unknown error",
    });
  });

  it("keeps Apple's reasons, distinct and counted, without tokens (#1616)", async () => {
    const refused = { outcome: "failed", reason: "403 InvalidProviderToken" } as const;
    const targetC = { ...targetB, id: "t3", address: "cc".repeat(32) };
    const targetD = { ...targetB, id: "t4", address: "dd".repeat(32) };
    const notifier = fakeNotifier({
      [TOKEN_A]: refused,
      [TOKEN_B]: refused,
      [targetC.address]: { outcome: "failed", reason: `reset /3/device/${TOKEN_A}` },
      [targetD.address]: "drop",
    });
    const result = await deliver(notifiers(notifier), row, [targetA, targetB, targetC, targetD]);
    expect(result).toEqual({
      outcome: "retry",
      dropTargetIds: ["t4"],
      error: "3 target(s) failed: 403 InvalidProviderToken ×2; reset /3/device/[token]",
    });
    const one = fakeNotifier({ [TOKEN_A]: refused });
    expect(await deliver(notifiers(one), row, [targetA])).toMatchObject({
      error: "1 target(s) failed: 403 InvalidProviderToken",
    });
  });

  it("gives up when every target is dead or has no notifier", async () => {
    expect(await deliver(notifiers(fakeNotifier({ [TOKEN_A]: "drop" })), row, [targetA])).toEqual({
      outcome: "give_up",
      dropTargetIds: ["t1"],
      error: "No reachable notification targets",
    });
    expect(await deliver(new Map(), row, [targetA])).toMatchObject({ outcome: "give_up" });
  });
});

describe("NotificationDrainer", () => {
  /** A repo whose drain hands `rows` to the real deliver path, batch by batch. */
  function drainingRepo(batches: ClaimedNotification[][], targets = [targetA]) {
    const results: DeliveryResult[] = [];
    repo.drain.mockImplementation(async (_limit: number, run: Deliver) => {
      const rows = batches.shift() ?? [];
      for (const r of rows) results.push(await run(r, targets));
      return {
        claimed: rows.length,
        sent: results.filter((x) => x.outcome === "sent").length,
        retried: 0,
        failed: 0,
      };
    });
    return results;
  }

  it("delivers claimed rows and keeps going while batches come back full", async () => {
    const results = drainingRepo([[row, { ...row, id: "n2" }], [{ ...row, id: "n3" }]]);
    const notifier = fakeNotifier();
    const drainer = new NotificationDrainer({ notifiers: [notifier], repo, batch: 2 });
    const summary = await drainer.drainOnce();
    expect(repo.drain).toHaveBeenCalledTimes(2);
    expect(repo.drain.mock.calls[0][0]).toBe(2);
    expect(results).toHaveLength(3);
    expect(summary?.claimed).toBe(3);
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining("sent"));
  });

  it("turns a throwing notifier into a retry, with tokens redacted", async () => {
    const results = drainingRepo([[row]]);
    const notifier = fakeNotifier({ [TOKEN_A]: new Error(`socket to ${TOKEN_A} reset`) });
    await new NotificationDrainer({ notifiers: [notifier], repo }).drainOnce();
    expect(results[0]).toEqual({
      outcome: "retry",
      dropTargetIds: [],
      error: "socket to [token] reset",
    });
    // Something that isn't an Error is reported too.
    const other = drainingRepo([[row]]);
    const odd = fakeNotifier();
    vi.mocked(odd.send).mockRejectedValueOnce("nope");
    await new NotificationDrainer({ notifiers: [odd], repo }).drainOnce();
    expect(other[0]).toMatchObject({ outcome: "retry", error: "nope" });
  });

  it("logs a failed drain without tokens and carries on", async () => {
    repo.drain.mockRejectedValueOnce(new Error(`lock on ${TOKEN_A}`)).mockRejectedValueOnce("x");
    const drainer = new NotificationDrainer({ notifiers: [fakeNotifier()], repo });
    expect(await drainer.drainOnce()).toEqual({ claimed: 0, sent: 0, retried: 0, failed: 0 });
    await drainer.drainOnce();
    const logged = vi.mocked(console.warn).mock.calls.flat().join(" ");
    expect(logged).toContain("[token]");
    expect(logged).not.toContain(TOKEN_A);
    expect(console.info).not.toHaveBeenCalled();
  });

  it("claims nothing while the process drains for a deploy", async () => {
    const drainer = new NotificationDrainer({
      notifiers: [fakeNotifier()],
      repo,
      draining: () => true,
    });
    expect(await drainer.drainOnce()).toBeNull();
    expect(repo.drain).not.toHaveBeenCalled();
  });

  it("runs on a timer, folds kicks into one more pass, and stops", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    repo.drain
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve({ claimed: 0, sent: 0, retried: 0, failed: 0 });
          }),
      )
      .mockResolvedValue({ claimed: 0, sent: 0, retried: 0, failed: 0 });
    const notifier = fakeNotifier();
    const drainer = new NotificationDrainer({ notifiers: [notifier], repo, intervalMs: 1000 });
    drainer.start();
    drainer.start();
    const first = drainer.kick();
    drainer.kick();
    release();
    await first;
    expect(repo.drain).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(repo.drain).toHaveBeenCalledTimes(3);
    drainer.stop();
    expect(notifier.close).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(repo.drain).toHaveBeenCalledTimes(3);
  });
});

describe("startNotificationDrainer", () => {
  it("starts no timer without APNs", () => {
    expect(startNotificationDrainer({})).toBeNull();
    expect(notificationsEnabled({})).toBe(false);
    expect(g[STARTED_KEY]).toBeUndefined();
  });

  it("starts once per process with APNs", () => {
    repo.drain.mockResolvedValue({ claimed: 0, sent: 0, retried: 0, failed: 0 });
    expect(notificationsEnabled(apnsEnv)).toBe(true);
    const drainer = startNotificationDrainer(apnsEnv);
    expect(drainer).toBeInstanceOf(NotificationDrainer);
    expect(startNotificationDrainer(apnsEnv)).toBe(drainer);
    expect(DRAIN_BATCH).toBeGreaterThan(0);
  });
});
