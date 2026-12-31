import { mkdtemp, mkdir, rm, writeFile, utimes, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderStatus } from "@groovenet/contracts";
import { FakeRedis } from "@/test-utils/fakeRedis";

const state = vi.hoisted(() => ({ redis: null as unknown, dir: "" }));
const jobs = vi.hoisted(() => ({ updateJob: vi.fn(), markJobStarted: vi.fn() }));
const registry = vi.hoisted(() => ({ list: vi.fn() }));
const settings = vi.hoisted(() => ({ optionsFor: vi.fn() }));
const outcome = vi.hoisted(() => ({ reportJobOutcome: vi.fn() }));
const drain = vi.hoisted(() => ({ isDraining: vi.fn() }));

vi.mock("@/lib/redis", () => ({ getRedisConnection: () => state.redis }));
vi.mock("@/server/services/audioAttachService", () => ({ audioLibraryDir: () => state.dir }));
vi.mock("@/server/services/redisJobService", () => ({ redisJobService: jobs }));
vi.mock("@/server/services/providerRegistryService", () => ({
  providerRegistryService: registry,
  providerQueueKey: (id: string) => `download_queue:${id}`,
}));
vi.mock("@/server/services/providerSettingsService", () => ({ providerSettingsService: settings }));
vi.mock("@/server/services/jobOutcomeService", () => outcome);
vi.mock("@/server/services/drainState", () => drain);

import {
  providerJobService,
  removeIncomingDir,
  startProviderJobReaper,
} from "../providerJobService";

let redis: FakeRedis;

function provider(id: string, accepts: string[], over: Partial<ProviderStatus> = {}) {
  return {
    id,
    kind: "fetch",
    routable: true,
    scopes: ["track"],
    accepts: accepts.map((link_kind) => ({ link_kind })),
    ...over,
  } as unknown as ProviderStatus;
}

const apple = provider("apple-music", ["apple_music"]);
const ytdlp = provider("yt-dlp", ["youtube", "soundcloud"]);
const data = {
  track_id: "t1",
  friend_id: 1,
  release_id: "r1",
  title: "Song",
  artist: "Artist",
  apple_music_url: "https://music.apple.com/x",
  youtube_url: "https://youtu.be/y",
  soundcloud_url: "https://soundcloud.com/z",
};

/** Mark a provider as having asked for jobs recently, as the claim route does. */
const claiming = (...ids: string[]) =>
  ids.forEach((id) => redis.strings.set(`provider_claimed:${id}`, "1"));

beforeEach(async () => {
  vi.resetAllMocks();
  redis = new FakeRedis();
  state.redis = redis;
  state.dir = await mkdtemp(path.join(os.tmpdir(), "provider-jobs-"));
  settings.optionsFor.mockResolvedValue({ quality: "best" });
  outcome.reportJobOutcome.mockResolvedValue({ status: 200, body: { reported: true } });
  drain.isDraining.mockReturnValue(false);
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(state.dir, { recursive: true, force: true });
});

describe("routeDownload", () => {
  it("queues on the provider for the best link and keeps the others as fallbacks", async () => {
    registry.list.mockResolvedValue([apple, ytdlp]);
    claiming("apple-music", "yt-dlp");

    await expect(providerJobService.routeDownload("job-1", data)).resolves.toBe(true);

    expect(await redis.lrange("download_queue:apple-music", 0, -1)).toEqual(["job-1"]);
    expect(await redis.llen("download_queue:yt-dlp")).toBe(0);
    const record = await providerJobService.get("job-1");
    expect(record?.job).toMatchObject({
      provider: "apple-music",
      op: "fetch",
      scope: "track",
      attempt: 1,
      source: { url: "https://music.apple.com/x", link_kind: "apple_music" },
      output: { dir: "job-1-1" },
      target: {
        friend_id: 1,
        release_id: "r1",
        tracks: [{ track_id: "t1", title: "Song", artist: "Artist" }],
      },
    });
    expect(record?.job.target.tracks[0].links).toEqual({
      apple_music: "https://music.apple.com/x",
      youtube: "https://youtu.be/y",
      soundcloud: "https://soundcloud.com/z",
    });
    expect(record?.chain.map((c) => c.link_kind)).toEqual(["youtube", "soundcloud"]);
    expect(jobs.updateJob).toHaveBeenCalledWith("job-1", { provider: "apple-music" });
  });

  it("marks an upgrade with the file it replaces", async () => {
    registry.list.mockResolvedValue([apple]);
    claiming("apple-music");
    await providerJobService.routeDownload(
      "job-1",
      { track_id: "t1", friend_id: 1, apple_music_url: "https://music.apple.com/x" },
      { local_audio_url: "t1.opus" },
    );
    const record = await providerJobService.get("job-1");
    expect(record?.job.replace).toEqual({ local_audio_url: "t1.opus" });
    await providerJobService.routeDownload("job-2", data);
    expect((await providerJobService.get("job-2"))?.job.replace).toBeUndefined();
  });

  it("skips a link no claiming provider accepts", async () => {
    registry.list.mockResolvedValue([apple, ytdlp]);
    claiming("yt-dlp");
    await providerJobService.routeDownload("job-1", data);
    expect(await redis.llen("download_queue:yt-dlp")).toBe(1);
    expect(await redis.llen("download_queue:apple-music")).toBe(0);
  });

  it("does not route to a provider that is not routable, not claiming, or does not take tracks", async () => {
    registry.list.mockResolvedValue([
      { ...apple, routable: false },
      provider("album-only", ["youtube"], { scopes: ["album"] } as Partial<ProviderStatus>),
      provider("importer", ["soundcloud"], { kind: "import" } as Partial<ProviderStatus>),
      { ...ytdlp }, // routable, but it has not asked for a job yet
    ]);
    claiming("apple-music", "album-only", "importer");
    await expect(providerJobService.routeDownload("job-1", data)).resolves.toBe(false);
    expect(await providerJobService.get("job-1")).toBeNull();
  });

  it("falls back to the shared queue when the registry cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    registry.list.mockRejectedValue(new Error("db down"));
    await expect(providerJobService.routeDownload("job-1", data)).resolves.toBe(false);
  });

  it("falls back to the shared queue with nothing claiming at all", async () => {
    registry.list.mockResolvedValue([apple]);
    await expect(providerJobService.routeDownload("job-1", data)).resolves.toBe(false);
  });

  it("falls back when links exist but none has a provider", async () => {
    registry.list.mockResolvedValue([apple]);
    claiming("apple-music");
    await expect(
      providerJobService.routeDownload("job-1", {
        track_id: "t1",
        friend_id: 1,
        youtube_url: "https://y",
      }),
    ).resolves.toBe(false);
  });

  it("ignores blank links and a provider that matches by host only", async () => {
    registry.list.mockResolvedValue([
      { ...apple, accepts: [{ url_host: "music.apple.com" }] } as unknown as ProviderStatus,
      ytdlp,
    ]);
    claiming("apple-music", "yt-dlp");
    await providerJobService.routeDownload("job-1", {
      ...data,
      apple_music_url: "  ",
      soundcloud_url: undefined,
    });
    const record = await providerJobService.get("job-1");
    expect(record?.job.provider).toBe("yt-dlp");
    expect(record?.chain).toEqual([]);
    expect(record?.job.target.release_id).toBe("r1");
  });

  it("sends nulls and blanks for what the request left out", async () => {
    registry.list.mockResolvedValue([ytdlp]);
    claiming("yt-dlp");
    await providerJobService.routeDownload("job-1", {
      track_id: "t1",
      friend_id: 1,
      youtube_url: "https://y",
    });
    const { job } = (await providerJobService.get("job-1"))!;
    expect(job.target.release_id).toBeNull();
    expect(job.target.tracks[0]).toMatchObject({ title: "", artist: "" });
  });
});

describe("claim", () => {
  async function queued() {
    registry.list.mockResolvedValue([apple, ytdlp]);
    claiming("apple-music", "yt-dlp");
    await providerJobService.routeDownload("job-1", data);
  }

  it("leases the job, marks it processing and passes the provider's options", async () => {
    await queued();
    const job = await providerJobService.claim("apple-music", 0);

    expect(job).toMatchObject({ job_id: "job-1", options: { quality: "best" }, lease_seconds: 90 });
    expect(settings.optionsFor).toHaveBeenCalledWith("apple-music", 1);
    expect(await redis.lrange("download_processing:apple-music", 0, -1)).toEqual(["job-1"]);
    expect(Number(await redis.zscore("download_leases:apple-music", "job-1"))).toBeGreaterThan(
      Date.now(),
    );
    expect(jobs.updateJob).toHaveBeenCalledWith("job-1", { status: "processing" });
    expect(jobs.markJobStarted).toHaveBeenCalledWith("job-1");
    expect(redis.strings.has("provider_claimed:apple-music")).toBe(true);
  });

  it("hands each job to one claimant, oldest first", async () => {
    registry.list.mockResolvedValue([apple]);
    claiming("apple-music");
    await providerJobService.routeDownload("job-1", data);
    await providerJobService.routeDownload("job-2", data);
    const [a, b, c] = await Promise.all([
      providerJobService.claim("apple-music", 0),
      providerJobService.claim("apple-music", 0),
      providerJobService.claim("apple-music", 0),
    ]);
    expect([a?.job_id, b?.job_id].sort()).toEqual(["job-1", "job-2"]);
    expect(c).toBeNull();
  });

  it("still hands the job over when settings cannot be read", async () => {
    await queued();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    settings.optionsFor.mockRejectedValue(new Error("db down"));
    const job = await providerJobService.claim("apple-music", 0);
    expect(job?.options).toEqual({});
  });

  it("drops a queue entry whose payload is gone and takes the next", async () => {
    await queued();
    await redis.rpush("download_queue:apple-music", "ghost");
    await redis.rpush("download_queue:apple-music", "job-1");
    // "ghost" is at the tail's other side; make it the first one taken
    redis.lists.set("download_queue:apple-music", ["job-1", "ghost"]);
    const job = await providerJobService.claim("apple-music", 0);
    expect(job?.job_id).toBe("job-1");
    expect(await redis.lrange("download_processing:apple-music", 0, -1)).toEqual(["job-1"]);
  });

  it("waits for a job that arrives while it polls", async () => {
    vi.useFakeTimers();
    registry.list.mockResolvedValue([apple]);
    claiming("apple-music");
    const claim = providerJobService.claim("apple-music", 5);
    await vi.advanceTimersByTimeAsync(600);
    await providerJobService.routeDownload("job-1", data);
    await vi.advanceTimersByTimeAsync(600);
    await expect(claim).resolves.toMatchObject({ job_id: "job-1" });
  });

  it("gives up at the deadline with nothing queued", async () => {
    vi.useFakeTimers();
    const claim = providerJobService.claim("apple-music", 2);
    await vi.advanceTimersByTimeAsync(2100);
    await expect(claim).resolves.toBeNull();
  });

  it("stops waiting once the process is draining", async () => {
    drain.isDraining.mockReturnValue(true);
    await expect(providerJobService.claim("apple-music", 15)).resolves.toBeNull();
  });
});

describe("renew", () => {
  it("extends a live lease and refreshes the claimer", async () => {
    registry.list.mockResolvedValue([apple]);
    claiming("apple-music");
    await providerJobService.routeDownload("job-1", data);
    await providerJobService.claim("apple-music", 0);
    redis.zsets.get("download_leases:apple-music")!.set("job-1", 1);

    const renewed = await providerJobService.renew("job-1");

    expect(renewed?.expiresAt).toBeGreaterThan(Date.now());
    expect(Number(await redis.zscore("download_leases:apple-music", "job-1"))).toBe(
      renewed?.expiresAt,
    );
  });

  it("refuses a job that was released, or never existed", async () => {
    registry.list.mockResolvedValue([apple]);
    claiming("apple-music");
    await providerJobService.routeDownload("job-1", data);
    await providerJobService.claim("apple-music", 0);
    await providerJobService.release((await providerJobService.get("job-1"))!);
    await expect(providerJobService.renew("job-1")).resolves.toBeNull();
    await expect(providerJobService.renew("nope")).resolves.toBeNull();
  });
});

describe("release", () => {
  it("is true for one caller only", async () => {
    registry.list.mockResolvedValue([apple]);
    claiming("apple-music");
    await providerJobService.routeDownload("job-1", data);
    await providerJobService.claim("apple-music", 0);
    const record = (await providerJobService.get("job-1"))!;
    expect(await providerJobService.release(record)).toBe(true);
    expect(await providerJobService.release(record)).toBe(false);
  });
});

describe("retryOrFail", () => {
  async function claimed(chainData = data) {
    registry.list.mockResolvedValue([apple, ytdlp]);
    claiming("apple-music", "yt-dlp");
    await providerJobService.routeDownload("job-1", chainData);
    await providerJobService.claim("apple-music", 0);
    const record = (await providerJobService.get("job-1"))!;
    await providerJobService.release(record);
    return record;
  }

  it("retries a retryable failure at the front of the same queue with a fresh directory", async () => {
    const record = await claimed();
    await redis.lpush("download_queue:apple-music", "other");

    await expect(
      providerJobService.retryOrFail(record, { message: "rate limited", retryable: true }),
    ).resolves.toBe("requeued");

    expect(await redis.lrange("download_queue:apple-music", 0, -1)).toEqual(["other", "job-1"]);
    const next = await providerJobService.get("job-1");
    expect(next?.job.attempt).toBe(2);
    expect(next?.job.output.dir).toBe("job-1-2");
    expect(jobs.updateJob).toHaveBeenLastCalledWith(
      "job-1",
      { status: "queued", progress: 0 },
      { logs: [expect.stringContaining("rate limited"), "Trying again (attempt 2 of 3)"] },
    );
  });

  it("moves to the track's next source when the failure is final", async () => {
    const record = await claimed();
    await expect(
      providerJobService.retryOrFail(record, { message: "not found", retryable: false }),
    ).resolves.toBe("requeued");

    expect(await redis.lrange("download_queue:yt-dlp", 0, -1)).toEqual(["job-1"]);
    const next = await providerJobService.get("job-1");
    expect(next).toMatchObject({
      job: {
        provider: "yt-dlp",
        attempt: 1,
        source: { link_kind: "youtube", url: "https://youtu.be/y" },
        output: { dir: "job-1-1" },
      },
    });
    expect(next?.chain.map((c) => c.link_kind)).toEqual(["soundcloud"]);
    expect(jobs.updateJob).toHaveBeenLastCalledWith(
      "job-1",
      { status: "queued", progress: 0, provider: "yt-dlp" },
      { logs: [expect.stringContaining("not found"), "Trying youtube with yt-dlp"] },
    );
  });

  it("fails the job and reports the outcome when every attempt and source is used", async () => {
    registry.list.mockResolvedValue([ytdlp]);
    claiming("yt-dlp");
    await providerJobService.routeDownload("job-1", {
      ...data,
      apple_music_url: undefined,
      soundcloud_url: undefined,
    });
    await providerJobService.claim("yt-dlp", 0);
    const record = (await providerJobService.get("job-1"))!;
    await providerJobService.release(record);
    const request = new Request("http://app/");

    await expect(
      providerJobService.retryOrFail(record, { message: "gone", retryable: false }, request),
    ).resolves.toBe("failed");

    expect(jobs.updateJob).toHaveBeenLastCalledWith(
      "job-1",
      expect.objectContaining({
        status: "failed",
        error: "Download failed: gone",
        result: expect.stringContaining('"provider":"yt-dlp"'),
      }),
      { terminal: true, logs: [expect.any(String), "ERROR: Download failed: gone"] },
    );
    expect(outcome.reportJobOutcome).toHaveBeenCalledWith("job-1", request);
    expect(await providerJobService.get("job-1")).toBeNull();
  });

  it("logs, and still fails the job, when the outcome cannot be reported", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    outcome.reportJobOutcome.mockRejectedValue(new Error("analytics down"));
    registry.list.mockResolvedValue([ytdlp]);
    claiming("yt-dlp");
    await providerJobService.routeDownload("job-1", {
      track_id: "t1",
      friend_id: 1,
      youtube_url: "https://y",
    });
    const record = (await providerJobService.get("job-1"))!;
    await expect(
      providerJobService.retryOrFail(record, { message: "gone", retryable: false }),
    ).resolves.toBe("failed");
    expect(error).toHaveBeenCalled();
  });

  it("records an empty track id for a job that somehow names no track", async () => {
    const record = await claimed();
    record.job.target.tracks = [];
    record.chain = [];
    await providerJobService.retryOrFail(record, { message: "bad", retryable: false });
    const result = JSON.parse(jobs.updateJob.mock.calls.at(-1)![1].result);
    expect(result.track_id).toBe("");
  });

  it("removes the failed attempt's scratch directory", async () => {
    const record = await claimed();
    const dir = path.join(state.dir, ".incoming", "apple-music", "job-1-1");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "half.m4a"), "x");
    await providerJobService.retryOrFail(record, { message: "bad", retryable: true });
    await expect(stat(dir)).rejects.toThrow();
  });
});

describe("reap", () => {
  async function leased() {
    registry.list.mockResolvedValue([apple, ytdlp]);
    claiming("apple-music", "yt-dlp");
    await providerJobService.routeDownload("job-1", data);
    await providerJobService.claim("apple-music", 0);
  }

  it("returns a job whose lease ran out to its queue, then fails it after the last attempt", async () => {
    await leased();
    const later = Date.now() + 100_000;

    await expect(providerJobService.reap(later)).resolves.toEqual({ requeued: 1, failed: 0 });
    expect(await redis.lrange("download_queue:apple-music", 0, -1)).toEqual(["job-1"]);
    expect(await redis.llen("download_processing:apple-music")).toBe(0);
    expect((await providerJobService.get("job-1"))?.job.attempt).toBe(2);

    // Two more lost leases: attempt 3 is the last, so the next one moves on to yt-dlp.
    await providerJobService.claim("apple-music", 0);
    await providerJobService.reap(later + 200_000);
    await providerJobService.claim("apple-music", 0);
    await providerJobService.reap(later + 400_000);
    expect(await redis.lrange("download_queue:yt-dlp", 0, -1)).toEqual(["job-1"]);
  });

  it("leaves a live lease alone", async () => {
    await leased();
    await expect(providerJobService.reap()).resolves.toEqual({ requeued: 0, failed: 0 });
    expect(await redis.llen("download_processing:apple-music")).toBe(1);
  });

  it("treats a processing entry with no lease as expired", async () => {
    await leased();
    redis.zsets.get("download_leases:apple-music")!.clear();
    await expect(providerJobService.reap()).resolves.toEqual({ requeued: 1, failed: 0 });
  });

  it("counts a job as failed when nothing is left to try", async () => {
    registry.list.mockResolvedValue([ytdlp]);
    claiming("yt-dlp");
    await providerJobService.routeDownload("job-1", {
      track_id: "t1",
      friend_id: 1,
      youtube_url: "https://y",
    });
    for (let i = 0; i < 3; i++) {
      await providerJobService.claim("yt-dlp", 0);
      const result = await providerJobService.reap(Date.now() + 100_000 * (i + 1));
      expect(result).toEqual(i < 2 ? { requeued: 1, failed: 0 } : { requeued: 0, failed: 1 });
    }
  });

  it("drops a processing entry whose payload expired", async () => {
    await redis.lpush("download_processing:apple-music", "ghost");
    await expect(providerJobService.reap()).resolves.toEqual({ requeued: 0, failed: 0 });
    expect(await redis.llen("download_processing:apple-music")).toBe(0);
  });

  it("does nothing twice when the other colour got there first", async () => {
    await leased();
    const record = (await providerJobService.get("job-1"))!;
    const release = vi.spyOn(providerJobService, "release").mockResolvedValue(false);
    await expect(providerJobService.reap(Date.now() + 100_000)).resolves.toEqual({
      requeued: 0,
      failed: 0,
    });
    release.mockRestore();
    expect(record.job.job_id).toBe("job-1");
  });
});

describe("scratch directories", () => {
  it("removes only what is inside a provider's incoming root", async () => {
    const root = path.join(state.dir, ".incoming", "apple-music");
    await mkdir(path.join(root, "job-1-1"), { recursive: true });
    await removeIncomingDir("apple-music", "../../../etc");
    await removeIncomingDir("apple-music", ".");
    await expect(stat(root)).resolves.toBeTruthy();
    await removeIncomingDir("apple-music", "job-1-1");
    await expect(stat(path.join(root, "job-1-1"))).rejects.toThrow();
  });

  it("sweeps directories older than a day", async () => {
    const root = path.join(state.dir, ".incoming", "yt-dlp");
    await mkdir(path.join(root, "old"), { recursive: true });
    await mkdir(path.join(root, "new"), { recursive: true });
    const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    await utimes(path.join(root, "old"), old, old);

    await expect(providerJobService.sweepIncoming()).resolves.toBe(1);
    await expect(stat(path.join(root, "old"))).rejects.toThrow();
    await expect(stat(path.join(root, "new"))).resolves.toBeTruthy();
  });

  it("never sweeps a provider's own dot-state, however old (#1724)", async () => {
    const root = path.join(state.dir, ".incoming", "apple-music");
    await mkdir(path.join(root, ".state"), { recursive: true });
    const old = new Date(Date.now() - 9 * 24 * 3600 * 1000);
    await utimes(path.join(root, ".state"), old, old);
    await expect(providerJobService.sweepIncoming()).resolves.toBe(0);
    await expect(stat(path.join(root, ".state"))).resolves.toBeTruthy();
  });

  it("sweeps nothing when there is no incoming directory", async () => {
    await expect(providerJobService.sweepIncoming()).resolves.toBe(0);
  });
});

describe("startProviderJobReaper", () => {
  it("starts its timers once, and a failing pass is logged", async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.redis = {
      scan: vi.fn().mockRejectedValue(new Error("redis down")),
    };
    delete (globalThis as { __groovenetProviderReaper?: boolean }).__groovenetProviderReaper;

    startProviderJobReaper();
    startProviderJobReaper();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(error).toHaveBeenCalledTimes(1);

    // The hourly sweep logs a failure too.
    vi.spyOn(providerJobService, "sweepIncoming").mockRejectedValue(new Error("disk"));
    await vi.advanceTimersByTimeAsync(3600_000);
    expect(error.mock.calls.some((call) => String(call[0]).includes("scratch sweep"))).toBe(true);
    delete (globalThis as { __groovenetProviderReaper?: boolean }).__groovenetProviderReaper;
  });
});
