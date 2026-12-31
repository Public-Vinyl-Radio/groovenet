import { promises as fs } from "node:fs";
import path from "node:path";
import {
  PROVIDER_CONTRACT_VERSION,
  PROVIDER_LEASE_SECONDS,
  PROVIDER_MAX_ATTEMPTS,
  type ProviderJob,
} from "@groovenet/contracts";
import { getRedisConnection } from "@/lib/redis";
import { audioLibraryDir } from "@/server/services/audioAttachService";
import { isDraining } from "@/server/services/drainState";
import { reportJobOutcome } from "@/server/services/jobOutcomeService";
import {
  providerQueueKey,
  providerRegistryService,
} from "@/server/services/providerRegistryService";
import { providerSettingsService } from "@/server/services/providerSettingsService";
import { redisJobService, type DownloadJobData } from "@/server/services/redisJobService";

/**
 * Per-provider download queues with leased REST claims (#1677, design §3.2).
 *
 * `download_queue:<id>` holds job ids. `jobs/next` moves one atomically (LMOVE) into
 * `download_processing:<id>` and records a lease in the sorted set
 * `download_leases:<id>` (score: expiry in ms). Progress renews the lease; a reaper
 * returns an expired one to its queue, up to `PROVIDER_MAX_ATTEMPTS`. LMOVE delivers a
 * job once, and the reaper only acts on what it removes from the processing list, so
 * both app colours can serve `next` and run the reaper during a deploy (#1477).
 *
 * The payload is `download_job:<jobId>`; the job's status hash `job:<id>` is the one
 * the Jobs page already reads, written by the app for provider jobs.
 */

export const processingKey = (id: string) => `download_processing:${id}`;
export const leaseKey = (id: string) => `download_leases:${id}`;
const recordKey = (jobId: string) => `download_job:${jobId}`;
const claimerKey = (id: string) => `provider_claimed:${id}`;

/** A provider counts as claiming for this long after it last asked for a job or reported on one. */
const CLAIMER_TTL_SECONDS = 600;
const RECORD_TTL_SECONDS = 7 * 24 * 3600;
const POLL_INTERVAL_MS = 500;

/** The directory a provider writes into, under the library's `.incoming/<provider>/`. */
export const incomingRoot = (providerId: string) =>
  path.join(audioLibraryDir(), ".incoming", providerId);

/** One source to try for a track: a provider that accepts the link, and the link. */
export type ChainEntry = { provider: string; link_kind: string; url: string };

/** What the app remembers about a provider job. The payload is `job` minus `options`. */
export type ProviderJobRecord = {
  job: Omit<ProviderJob, "options">;
  /** Sources to try next if this one fails for good, in order. */
  chain: ChainEntry[];
  max_attempts: number;
};

const LADDER = [
  ["apple_music", "apple_music_url"],
  ["youtube", "youtube_url"],
  ["soundcloud", "soundcloud_url"],
] as const;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const redis = () => getRedisConnection();

async function readRecord(jobId: string): Promise<ProviderJobRecord | null> {
  const raw = await redis().get(recordKey(jobId));
  return raw ? (JSON.parse(raw) as ProviderJobRecord) : null;
}

async function writeRecord(record: ProviderJobRecord): Promise<void> {
  await redis().set(recordKey(record.job.job_id), JSON.stringify(record), "EX", RECORD_TTL_SECONDS);
}

/** Remove a provider's scratch directory for one attempt. Best effort. */
export async function removeIncomingDir(providerId: string, dir: string): Promise<void> {
  const root = incomingRoot(providerId);
  const target = path.resolve(root, dir);
  if (target === root || !target.startsWith(root + path.sep)) return;
  await fs.rm(target, { recursive: true, force: true }).catch(() => undefined);
}

const outputDirFor = (jobId: string, attempt: number) => `${jobId}-${attempt}`;

export const providerJobService = {
  /**
   * Queue a download for a track on the provider that accepts its best link. False
   * when no provider that is claiming accepts any of them, so the caller falls back
   * to the shared `download_queue` exactly as before. `replace` marks an upgrade of the
   * file the track has now.
   */
  async routeDownload(
    jobId: string,
    data: Omit<DownloadJobData, "job_id">,
    replace?: { local_audio_url: string },
  ): Promise<boolean> {
    let providers: Awaited<ReturnType<typeof providerRegistryService.list>>;
    try {
      providers = await providerRegistryService.list();
    } catch (error) {
      // An unreadable registry must not stop a download: the shared queue still works.
      console.error("Could not read the provider registry; using download_queue:", error);
      return false;
    }
    const claiming = new Set<string>();
    for (const p of providers) {
      if (p.routable && (await redis().exists(claimerKey(p.id))) === 1) claiming.add(p.id);
    }
    if (claiming.size === 0) return false;

    const links: Record<string, string> = {};
    const chain: ChainEntry[] = [];
    for (const [kind, key] of LADDER) {
      const url = (data[key] ?? "").trim();
      if (!url) continue;
      links[kind] = url;
      const provider = providers.find(
        (p) =>
          claiming.has(p.id) &&
          p.kind === "fetch" &&
          p.scopes?.includes("track") &&
          p.accepts?.some((a) => "link_kind" in a && a.link_kind === kind),
      );
      if (provider) chain.push({ provider: provider.id, link_kind: kind, url });
    }
    if (chain.length === 0) return false;

    const [first, ...rest] = chain;
    const record: ProviderJobRecord = {
      job: {
        contract: PROVIDER_CONTRACT_VERSION,
        job_id: jobId,
        provider: first.provider,
        op: "fetch",
        scope: "track",
        attempt: 1,
        lease_seconds: PROVIDER_LEASE_SECONDS,
        target: {
          friend_id: data.friend_id,
          release_id: data.release_id ?? null,
          tracks: [
            {
              track_id: data.track_id,
              position: null,
              title: data.title ?? "",
              artist: data.artist ?? "",
              duration_seconds: null,
              isrc: null,
              links,
            },
          ],
        },
        source: { url: first.url, link_kind: first.link_kind },
        // An upgrade (#1053): the attach service keeps the old file until the row accepts the new.
        ...(replace ? { replace } : {}),
        output: { dir: outputDirFor(jobId, 1) },
      },
      chain: rest,
      max_attempts: PROVIDER_MAX_ATTEMPTS,
    };
    await writeRecord(record);
    await redis().lpush(providerQueueKey(first.provider), jobId);
    await redisJobService.updateJob(jobId, { provider: first.provider });
    return true;
  },

  /**
   * Claim the next job queued for a provider, waiting up to `waitSeconds` for one.
   * The job is leased; null when nothing came.
   */
  async claim(providerId: string, waitSeconds: number): Promise<ProviderJob | null> {
    await redis().set(claimerKey(providerId), "1", "EX", CLAIMER_TTL_SECONDS);
    const deadline = Date.now() + waitSeconds * 1000;
    for (;;) {
      const jobId = await redis().lmove(
        providerQueueKey(providerId),
        processingKey(providerId),
        "RIGHT",
        "LEFT",
      );
      if (jobId) {
        const job = await this.lease(providerId, jobId);
        if (job) return job;
        continue; // a queue entry with no payload was dropped; look at the next one
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0 || isDraining()) return null;
      await sleep(Math.min(POLL_INTERVAL_MS, remaining));
    }
  },

  async lease(providerId: string, jobId: string): Promise<ProviderJob | null> {
    const record = await readRecord(jobId);
    if (!record) {
      await redis().lrem(processingKey(providerId), 1, jobId);
      return null;
    }
    await redis().zadd(leaseKey(providerId), Date.now() + PROVIDER_LEASE_SECONDS * 1000, jobId);
    await redisJobService.updateJob(jobId, { status: "processing" });
    await redisJobService.markJobStarted(jobId);
    let options: Record<string, unknown> = {};
    try {
      options = await providerSettingsService.optionsFor(providerId, record.job.target.friend_id);
    } catch (error) {
      // A settings read must not strand a queued download; the provider uses its defaults.
      console.error("Could not read provider settings for %s:", providerId, error);
    }
    return { ...record.job, options };
  },

  /**
   * Renew a lease. Null when the job is not leased to this provider any more (it was
   * requeued, or finished): the provider should stop working on it.
   */
  async renew(jobId: string): Promise<{ record: ProviderJobRecord; expiresAt: number } | null> {
    const record = await readRecord(jobId);
    if (!record) return null;
    const id = record.job.provider;
    const expiresAt = Date.now() + PROVIDER_LEASE_SECONDS * 1000;
    // XX: only a lease that still exists. The reaper's ZREM wins over a late renewal.
    const changed = await redis().zadd(leaseKey(id), "XX", "CH", expiresAt, jobId);
    if (changed !== 1) return null;
    await redis().set(claimerKey(id), "1", "EX", CLAIMER_TTL_SECONDS);
    return { record, expiresAt };
  },

  async get(jobId: string): Promise<ProviderJobRecord | null> {
    return readRecord(jobId);
  },

  /**
   * Take the job off its provider's processing list. True for the one caller that
   * did, so a result and the reaper cannot both act on the same lease.
   */
  async release(record: ProviderJobRecord): Promise<boolean> {
    const id = record.job.provider;
    const removed = await redis().lrem(processingKey(id), 1, record.job.job_id);
    await redis().zrem(leaseKey(id), record.job.job_id);
    return removed === 1;
  },

  /**
   * After a failed attempt that was released: retry the same source (when allowed),
   * else move to the track's next source, else fail the job for good.
   */
  async retryOrFail(
    record: ProviderJobRecord,
    failure: { message: string; retryable: boolean; code?: string },
    request?: Request,
  ): Promise<"requeued" | "failed"> {
    const { job } = record;
    await removeIncomingDir(job.provider, job.output.dir);
    const log = `Attempt ${job.attempt} with ${job.provider} failed: ${failure.message}`;

    if (failure.retryable && job.attempt < record.max_attempts) {
      const attempt = job.attempt + 1;
      const next: ProviderJobRecord = {
        ...record,
        job: { ...job, attempt, output: { dir: outputDirFor(job.job_id, attempt) } },
      };
      await writeRecord(next);
      await redisJobService.updateJob(
        job.job_id,
        { status: "queued", progress: 0 },
        { logs: [log, `Trying again (attempt ${attempt} of ${record.max_attempts})`] },
      );
      // The consumer takes from the right, so a retry goes to the front.
      await redis().rpush(providerQueueKey(job.provider), job.job_id);
      return "requeued";
    }

    const [source, ...rest] = record.chain;
    if (source) {
      const next: ProviderJobRecord = {
        ...record,
        job: {
          ...job,
          provider: source.provider,
          attempt: 1,
          source: { url: source.url, link_kind: source.link_kind },
          output: { dir: outputDirFor(job.job_id, 1) },
        },
        chain: rest,
      };
      await writeRecord(next);
      await redisJobService.updateJob(
        job.job_id,
        { status: "queued", progress: 0, provider: source.provider },
        { logs: [log, `Trying ${source.link_kind} with ${source.provider}`] },
      );
      await redis().lpush(providerQueueKey(source.provider), job.job_id);
      return "requeued";
    }

    await this.failJob(record, failure.message, log, request);
    return "failed";
  },

  /** End a job as failed and report its outcome. */
  async failJob(
    record: ProviderJobRecord,
    message: string,
    log: string,
    request?: Request,
  ): Promise<void> {
    const { job } = record;
    const [track] = job.target.tracks;
    const error = `Download failed: ${message}`;
    await redisJobService.updateJob(
      job.job_id,
      {
        status: "failed",
        progress: 0,
        error,
        result: JSON.stringify({
          success: false,
          error,
          provider: job.provider,
          track_id: track?.track_id ?? "",
          friend_id: job.target.friend_id,
        }),
      },
      { terminal: true, logs: [log, `ERROR: ${error}`] },
    );
    await redis().del(recordKey(job.job_id));
    await reportJobOutcome(job.job_id, request).catch((e) =>
      console.error("Could not report the outcome of job %s:", job.job_id, e),
    );
  },

  /**
   * Return expired leases to their queues. Idempotent: it only acts on a job it
   * removed from a processing list itself, so two app colours can run it at once.
   */
  async reap(now = Date.now()): Promise<{ requeued: number; failed: number }> {
    const counts = { requeued: 0, failed: 0 };
    let cursor = "0";
    const lists: string[] = [];
    do {
      const [next, keys] = await redis().scan(
        cursor,
        "MATCH",
        "download_processing:*",
        "COUNT",
        100,
      );
      cursor = next;
      lists.push(...keys);
    } while (cursor !== "0");

    for (const list of lists) {
      const providerId = list.slice("download_processing:".length);
      for (const jobId of await redis().lrange(list, 0, -1)) {
        const score = await redis().zscore(leaseKey(providerId), jobId);
        if (score !== null && Number(score) > now) continue;
        const record = await readRecord(jobId);
        if (!record) {
          await redis().lrem(list, 1, jobId);
          await redis().zrem(leaseKey(providerId), jobId);
          continue;
        }
        if (!(await this.release(record))) continue;
        const outcome = await this.retryOrFail(record, {
          message: "the provider stopped reporting (lease_expired)",
          retryable: true,
          code: "lease_expired",
        });
        counts[outcome === "failed" ? "failed" : "requeued"] += 1;
      }
    }
    return counts;
  },

  /**
   * Remove scratch directories no job owns any more: older than a day, whatever left them.
   * A name starting with a dot is the provider's own state (a downloaded credential, #1724)
   * and is never swept.
   */
  async sweepIncoming(now = Date.now(), maxAgeMs = 24 * 3600 * 1000): Promise<number> {
    const base = path.join(audioLibraryDir(), ".incoming");
    let removed = 0;
    const providers = await fs.readdir(base).catch(() => [] as string[]);
    for (const providerId of providers) {
      const dir = path.join(base, providerId);
      for (const entry of await fs.readdir(dir).catch(() => [] as string[])) {
        if (entry.startsWith(".")) continue;
        const target = path.join(dir, entry);
        const stat = await fs.stat(target).catch(() => null);
        if (stat && now - stat.mtimeMs > maxAgeMs) {
          await fs.rm(target, { recursive: true, force: true }).catch(() => undefined);
          removed += 1;
        }
      }
    }
    return removed;
  },
};

const REAP_INTERVAL_MS = 15_000;
const SWEEP_INTERVAL_MS = 3600_000;

/**
 * The lease reaper and scratch sweeper (#1677). Both colours run them; each acts only
 * on what it takes out of a list or off disk itself.
 */
export function startProviderJobReaper(): void {
  const g = globalThis as { __groovenetProviderReaper?: boolean };
  if (g.__groovenetProviderReaper) return;
  g.__groovenetProviderReaper = true;
  setInterval(() => {
    providerJobService.reap().catch((error) => console.error("Provider job reaper failed:", error));
  }, REAP_INTERVAL_MS).unref();
  setInterval(() => {
    providerJobService
      .sweepIncoming()
      .catch((error) => console.error("Provider scratch sweep failed:", error));
  }, SWEEP_INTERVAL_MS).unref();
}
