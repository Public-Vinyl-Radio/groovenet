import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderStatus } from "@groovenet/contracts";
import { disconnectRedis, getRedisConnection } from "@/lib/redis";

// Provider queues against a REAL Redis (#1677): LMOVE hands each job to one claimant, a lease
// survives renewal and a swap of app colours, and the reaper puts an expired one back. Only
// run when RUN_REDIS_TESTS=1 with REDIS_URL pointing at a disposable Redis (`just redis-test`).

const registry = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/server/services/providerRegistryService", () => ({
  providerRegistryService: registry,
  providerQueueKey: (id: string) => `download_queue:${id}`,
}));
vi.mock("@/server/services/providerSettingsService", () => ({
  providerSettingsService: { optionsFor: vi.fn().mockResolvedValue({}) },
}));
vi.mock("@/server/services/jobOutcomeService", () => ({
  reportJobOutcome: vi.fn().mockResolvedValue({ status: 200, body: { reported: true } }),
}));

import { providerJobService } from "../providerJobService";

const RUN = process.env.RUN_REDIS_TESTS === "1";

const ytdlp = {
  id: "yt-dlp",
  kind: "fetch",
  routable: true,
  scopes: ["track"],
  accepts: [{ link_kind: "youtube" }],
} as unknown as ProviderStatus;

const data = { track_id: "t1", friend_id: 1, youtube_url: "https://youtu.be/x" };

describe.skipIf(!RUN)("provider job queue (Redis integration)", () => {
  let redis: ReturnType<typeof getRedisConnection>;
  let audio: string;

  beforeAll(async () => {
    redis = getRedisConnection();
    audio = await mkdtemp(path.join(os.tmpdir(), "provider-queue-"));
    process.env.AUDIO_DIR = audio;
  });

  beforeEach(async () => {
    await redis.flushdb();
    registry.list.mockResolvedValue([ytdlp]);
    await redis.set("provider_claimed:yt-dlp", "1");
  });

  afterAll(async () => {
    await redis.flushdb();
    disconnectRedis();
    await rm(audio, { recursive: true, force: true });
  });

  it("routes, claims, renews and releases a job", async () => {
    await expect(providerJobService.routeDownload("job-1", data)).resolves.toBe(true);
    expect(await redis.llen("download_queue:yt-dlp")).toBe(1);

    const job = await providerJobService.claim("yt-dlp", 0);
    expect(job).toMatchObject({ job_id: "job-1", provider: "yt-dlp", attempt: 1 });
    expect(await redis.llen("download_queue:yt-dlp")).toBe(0);
    expect(await redis.lrange("download_processing:yt-dlp", 0, -1)).toEqual(["job-1"]);
    expect(await providerJobService.claim("yt-dlp", 0)).toBeNull();

    expect(await providerJobService.renew("job-1")).not.toBeNull();
    const record = (await providerJobService.get("job-1"))!;
    expect(await providerJobService.release(record)).toBe(true);
    expect(await providerJobService.release(record)).toBe(false);
    expect(await providerJobService.renew("job-1")).toBeNull();
  });

  it("hands a job to exactly one of several concurrent claimants", async () => {
    await providerJobService.routeDownload("job-1", data);
    const claims = await Promise.all(
      Array.from({ length: 8 }, () => providerJobService.claim("yt-dlp", 0)),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it("returns an expired lease to the front of its queue, then fails after the last attempt", async () => {
    await providerJobService.routeDownload("job-1", data);
    await providerJobService.routeDownload("job-2", { ...data, track_id: "t2" });
    await providerJobService.claim("yt-dlp", 0); // job-1, the oldest
    expect(await providerJobService.reap()).toEqual({ requeued: 0, failed: 0 });

    const later = Date.now() + 120_000;
    expect(await providerJobService.reap(later)).toEqual({ requeued: 1, failed: 0 });
    // Retried first, ahead of job-2 which was waiting.
    expect((await providerJobService.claim("yt-dlp", 0))?.job_id).toBe("job-1");
    expect((await providerJobService.get("job-1"))?.job.attempt).toBe(2);

    await providerJobService.reap(later + 120_000);
    await providerJobService.claim("yt-dlp", 0);
    const last = await providerJobService.reap(later + 240_000);
    expect(last).toEqual({ requeued: 0, failed: 1 });
    expect(await providerJobService.get("job-1")).toBeNull();
  });
});
