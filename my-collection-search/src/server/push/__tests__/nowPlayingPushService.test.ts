import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApnsClient } from "../apnsClient";
import type { ServerPlayer } from "@groovenet/contracts";
import {
  LEASE_SECONDS,
  NowPlayingPushService,
  RENEW_MS,
  startNowPlayingPush,
  type NowPlayingPushServiceDeps,
} from "../nowPlayingPushService";
import type { PlayerStreamHandlers } from "../playerEventStream";
import { player, tokenRow } from "./fixtures";

const followPlayerEvents = vi.hoisted(() => vi.fn(() => () => {}));
vi.mock("../playerEventStream", () => ({ followPlayerEvents }));
vi.mock("@/server/repositories/nowPlayingPushRepository", () => ({
  nowPlayingPushRepository: {
    acquireLease: vi.fn(async () => false),
    releaseLease: vi.fn(async () => {}),
  },
}));

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const config = {
  key: privateKey,
  keyId: "K",
  teamId: "T",
  topic: "groovenet.DJPlaylist-Mobile",
  env: "sandbox" as const,
};

/** The lease row as Postgres keeps it: one owner until it runs out. */
function sharedLease(now: () => number) {
  let row: { owner: string; expires: number } | null = null;
  return {
    acquireLease: vi.fn(async (owner: string, seconds: number) => {
      if (!row || row.owner === owner || row.expires <= now()) {
        row = { owner, expires: now() + seconds * 1000 };
      }
      return row.owner === owner;
    }),
    releaseLease: vi.fn(async (owner: string) => {
      if (row?.owner === owner) row = null;
    }),
  };
}

/** A worker fanning every snapshot out to whichever colours follow it. */
function fakeWorker() {
  const followers = new Set<PlayerStreamHandlers>();
  return {
    follow: (handlers: PlayerStreamHandlers) => {
      followers.add(handlers);
      return () => followers.delete(handlers);
    },
    list: (players: ServerPlayer[]) => followers.forEach((f) => f.players(players)),
    snapshot: (p: ServerPlayer) => followers.forEach((f) => f.snapshot(p)),
    get followers() {
      return followers.size;
    },
  };
}

function colour(
  name: string,
  lease: ReturnType<typeof sharedLease>,
  worker: ReturnType<typeof fakeWorker>,
  push: NowPlayingPushServiceDeps["push"],
  over: Partial<NowPlayingPushServiceDeps> = {},
) {
  return new NowPlayingPushService({
    config,
    workerUrl: "http://player-worker:8090",
    apiKey: "k".repeat(32),
    owner: name,
    repo: {
      ...lease,
      liveSessions: async () => [tokenRow()],
      startTokens: async () => [],
      endSessions: async () => {},
      drop: async () => {},
      setEnvironment: async () => {},
    },
    push,
    follow: worker.follow,
    draining: () => false,
    ...over,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (globalThis as Record<string, unknown>).__groovenetNowPlayingPush;
});

describe("NowPlayingPushService", () => {
  it("sends from one colour only while blue and green both run", async () => {
    const lease = sharedLease(Date.now);
    const worker = fakeWorker();
    const push = vi.fn(async () => "sent" as const);
    const blue = colour("blue", lease, worker, push);
    const green = colour("green", lease, worker, push);
    blue.start();
    await vi.advanceTimersByTimeAsync(0);
    green.start();
    await vi.advanceTimersByTimeAsync(0);
    expect([blue.leading, green.leading]).toEqual([true, false]);
    expect(worker.followers).toBe(1);

    worker.list([player()]);
    worker.snapshot(player({ volume: 60 }));
    await vi.advanceTimersByTimeAsync(RENEW_MS * 3);
    expect(push).toHaveBeenCalledTimes(1);

    // Blue drains: it hands the lease back and green takes over on its next tick.
    await blue.stop();
    expect(blue.leading).toBe(false);
    await vi.advanceTimersByTimeAsync(RENEW_MS);
    expect(green.leading).toBe(true);
    expect(worker.followers).toBe(1);
    await green.stop();
  });

  it("lets the other colour take over once a crashed leader's lease runs out", async () => {
    const lease = sharedLease(Date.now);
    const worker = fakeWorker();
    const push = vi.fn(async () => "sent" as const);
    const blue = colour("blue", lease, worker, push);
    const green = colour("green", lease, worker, push);
    await blue.tick();
    await green.tick();
    expect(green.leading).toBe(false);
    // Blue stops renewing (crashed) without releasing.
    await vi.advanceTimersByTimeAsync(LEASE_SECONDS * 1000);
    await green.tick();
    expect(green.leading).toBe(true);
    // Blue comes back: it lost the lease and stops sending.
    await blue.tick();
    expect(blue.leading).toBe(false);
  });

  it("stops and releases the lease once the process drains", async () => {
    const lease = sharedLease(Date.now);
    const worker = fakeWorker();
    let draining = false;
    const blue = colour("blue", lease, worker, vi.fn(), { draining: () => draining });
    blue.start();
    blue.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(blue.leading).toBe(true);
    draining = true;
    await vi.advanceTimersByTimeAsync(RENEW_MS);
    expect(blue.leading).toBe(false);
    expect(lease.releaseLease).toHaveBeenCalledWith("blue");
    expect(worker.followers).toBe(0);
  });

  it("treats a lease error as not leading", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const lease = sharedLease(Date.now);
    const blue = colour("blue", lease, fakeWorker(), vi.fn());
    await blue.tick();
    lease.acquireLease.mockRejectedValueOnce(new Error("db down"));
    await blue.tick();
    expect(blue.leading).toBe(false);
    lease.acquireLease.mockRejectedValueOnce("odd");
    await blue.tick();
    expect(warn).toHaveBeenCalledWith("[now-playing-push] lease: db down");
    expect(warn).toHaveBeenCalledWith("[now-playing-push] lease: odd");
  });

  it("skips a tick while the previous one runs", async () => {
    const lease = sharedLease(Date.now);
    const blue = colour("blue", lease, fakeWorker(), vi.fn());
    await Promise.all([blue.tick(), blue.tick()]);
    expect(lease.acquireLease).toHaveBeenCalledTimes(1);
  });

  it("ends sessions of a player the worker stops listing", async () => {
    const lease = sharedLease(Date.now);
    const worker = fakeWorker();
    const push = vi.fn(async () => "sent" as const);
    const blue = colour("blue", lease, worker, push);
    await blue.tick();
    worker.snapshot(player());
    await vi.advanceTimersByTimeAsync(1000);
    worker.list([player()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(push).toHaveBeenCalledTimes(1);
    worker.list([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(push.mock.calls.map((c) => (c as unknown[])[1])).toMatchObject([
      { aps: { event: "update" } },
      { aps: { event: "end" } },
    ]);
  });

  it("uses the real APNs client and worker stream by default, and the default owner and repo", async () => {
    const blue = new NowPlayingPushService({
      config,
      workerUrl: "http://player-worker:8090",
      apiKey: "k".repeat(32),
      draining: () => false,
    });
    expect(blue.owner).toMatch(/-\d+-[0-9a-f]{8}$/);
    const { nowPlayingPushRepository } =
      await import("@/server/repositories/nowPlayingPushRepository");
    vi.mocked(nowPlayingPushRepository.acquireLease).mockResolvedValueOnce(true);
    await blue.tick();
    expect(blue.leading).toBe(true);
    expect(followPlayerEvents).toHaveBeenCalledWith(
      { workerUrl: "http://player-worker:8090", apiKey: "k".repeat(32) },
      expect.any(Object),
    );
    await blue.stop();
  });
});

describe("default push (#1610)", () => {
  it("sends each token to its own environment and remembers what it learned", async () => {
    const { ApnsClient } = await import("../apnsClient");
    const sendTo = vi
      .spyOn(ApnsClient.prototype, "sendTo")
      .mockResolvedValueOnce({ outcome: "sent", environment: "production" })
      .mockResolvedValueOnce({ outcome: "sent", environment: "sandbox" })
      .mockResolvedValueOnce({ outcome: "drop" });
    const setEnvironment = vi.fn(async () => {});
    const lease = sharedLease(Date.now);
    const worker = fakeWorker();
    const service = new NowPlayingPushService({
      config,
      workerUrl: "http://player-worker:8090",
      apiKey: "k".repeat(32),
      owner: "blue",
      repo: {
        ...lease,
        liveSessions: async () => [
          tokenRow({ environment: null }),
          tokenRow({ id: "row-2", token: "bb".repeat(32), environment: "sandbox" }),
          tokenRow({ id: "row-3", token: "cc".repeat(32), environment: null }),
        ],
        startTokens: async () => [],
        endSessions: async () => {},
        drop: async () => {},
        setEnvironment,
      },
      follow: worker.follow,
      draining: () => false,
    });
    await service.tick();
    worker.list([player()]);
    worker.snapshot(player({ volume: 60 }));
    await vi.advanceTimersByTimeAsync(RENEW_MS);
    expect(sendTo.mock.calls.map((c) => [c[0], c[3]])).toEqual([
      ["aa".repeat(32), null],
      ["bb".repeat(32), "sandbox"],
      ["cc".repeat(32), null],
    ]);
    // Learned for the token that had none; nothing to store for a known one or a drop.
    expect(setEnvironment).toHaveBeenCalledTimes(1);
    expect(setEnvironment).toHaveBeenCalledWith("aa".repeat(32), "production");
    // One provider token with the banner notifier (#1616).
    const { apnsProviderFor } = await import("../apnsClient");
    expect((service as unknown as { client: ApnsClient }).client.provider).toBe(
      apnsProviderFor(config),
    );
    setEnvironment.mockRejectedValueOnce(new Error("db down"));
    sendTo.mockResolvedValueOnce({ outcome: "sent", environment: "sandbox" });
    worker.snapshot(player({ volume: 20 }));
    await vi.advanceTimersByTimeAsync(RENEW_MS);
    await service.stop();
    sendTo.mockRestore();
  });
});

describe("startNowPlayingPush", () => {
  const env = {
    APNS_KEY: pem,
    APNS_KEY_ID: "KEY1234567",
    APNS_TEAM_ID: "TEAM456789",
    APNS_TOPIC: "groovenet.DJPlaylist-Mobile",
    PLAYER_WORKER_URL: "http://player-worker:8090",
    PLAYER_API_KEY: "k".repeat(32),
  };

  it("is off, with no timers, when APNs is unset", () => {
    const timers = vi.getTimerCount();
    expect(startNowPlayingPush({})).toBeNull();
    expect(vi.getTimerCount()).toBe(timers);
  });

  it("is off when server players are not configured", () => {
    expect(startNowPlayingPush({ ...env, PLAYER_API_KEY: "short" })).toBeNull();
    expect(startNowPlayingPush({ ...env, PLAYER_WORKER_URL: "" })).toBeNull();
  });

  it("starts once per process", async () => {
    const service = startNowPlayingPush(env);
    expect(service).toBeInstanceOf(NowPlayingPushService);
    expect(startNowPlayingPush(env)).toBe(service);
    await service?.stop();
  });
});
