import { randomUUID } from "crypto";
import type { AlbumAboutBackfillRequest, AlbumAboutBackfillRun } from "@groovenet/contracts";
import type { ChainableCommander } from "ioredis";
import { withDbTransaction } from "@/lib/serverDb";
import { getRedisConnection } from "@/lib/redis";
import {
  albumFactsRepository,
  type FactsBackfillCandidate,
} from "@/server/repositories/albumFactsRepository";
import {
  fillMasterYears,
  MASTER_REQUEST_DELAY_MS,
  writeReleaseFacts,
  type FillMasterYearsOptions,
} from "@/server/services/albumFactsService";
import { hasDiscogsToken } from "@/server/services/discogsApiClient";
import { getReleasePath, loadAlbum } from "@/server/services/discogsManifestService";

/**
 * "About this record" backfill (#1331): parse every album's saved Discogs
 * release into facts, then fetch the master years still missing.
 *
 * Same shape as the embedded-tags backfill: `start` returns the totals, the
 * work carries on in the background and writes counters to a Redis hash that
 * `getRun` reads.
 *
 * - **Idempotent.** An album whose parse is unchanged is skipped (`unchanged`)
 *   unless `force`; a master already stored, found or not, is never fetched.
 * - **Resumable.** Each album and each master is saved as it is done, so a run
 *   stopped by a restart, or cut short by `master_limit`, picks up the rest.
 * - **Offline except masters.** The facts come from the files on disk. The
 *   master step is the only Discogs call: one request per
 *   `MASTER_REQUEST_DELAY_MS`, and only with a token.
 * - **Scoped** by `friend_id`: that library's albums, and the masters they name.
 */
export const RUN_KEY_PREFIX = "albumabout:run:";
const RUN_TTL_SECONDS = 86_400;
const MAX_ERRORS = 50;

export const runKey = (runId: string) => `${RUN_KEY_PREFIX}${runId}`;

const toInt = (value: string | undefined) => {
  const parsed = parseInt(value ?? "0", 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

type MastersSkipped = "no_token" | "disabled" | null;

export type AlbumAboutBackfillDeps = {
  hasToken?: () => boolean;
  masters?: FillMasterYearsOptions;
};

export class AlbumAboutBackfillService {
  private redis = getRedisConnection();

  constructor(private deps: AlbumAboutBackfillDeps = {}) {}

  async start(request: AlbumAboutBackfillRequest = {}): Promise<AlbumAboutBackfillRun> {
    const candidates = await albumFactsRepository.listBackfillCandidates(request.friend_id);
    const runId = randomUUID();
    const now = Date.now();
    const key = runKey(runId);
    const skipped = this.mastersSkipped(request);

    await this.redis
      .multi()
      .hset(key, {
        run_id: runId,
        phase: "facts",
        total: String(candidates.length),
        masters_skipped: skipped ?? "",
        started_at: String(now),
        updated_at: String(now),
      })
      .expire(key, RUN_TTL_SECONDS)
      .exec();

    void this.execute(runId, candidates, request).catch((error) => {
      console.error("[album-about] run %s aborted:", runId, error);
    });

    return {
      run_id: runId,
      phase: "facts",
      total: candidates.length,
      parsed: 0,
      unchanged: 0,
      missing_files: 0,
      failed: 0,
      with_credits: 0,
      with_companies: 0,
      with_notes: 0,
      reissue_format: 0,
      masters: { total: 0, fetched: 0, not_found: 0, failed: 0, skipped },
      original_years_updated: 0,
      errors: [],
      started_at: now,
      updated_at: now,
      complete: false,
    };
  }

  private mastersSkipped(request: AlbumAboutBackfillRequest): MastersSkipped {
    if (request.masters === false) return "disabled";
    return (this.deps.hasToken ?? hasDiscogsToken)() ? null : "no_token";
  }

  /** Runs to completion; exported for tests, which await it instead of polling. */
  async execute(
    runId: string,
    candidates: FactsBackfillCandidate[],
    request: AlbumAboutBackfillRequest,
  ): Promise<void> {
    const key = runKey(runId);
    for (const candidate of candidates) {
      const pipeline = this.redis.pipeline();
      try {
        const path = getReleasePath(candidate.username, candidate.release_id);
        const release = path ? loadAlbum(path) : null;
        if (!release) {
          pipeline.hincrby(key, "missing_files", 1);
        } else {
          const { outcome, facts } = await withDbTransaction((client) =>
            writeReleaseFacts(client, candidate.release_id, candidate.friend_id, release, {
              force: request.force === true,
            }),
          );
          pipeline.hincrby(
            key,
            outcome === "written"
              ? "parsed"
              : outcome === "unchanged"
                ? "unchanged"
                : "missing_files",
            1,
          );
          if (outcome !== "no_album") {
            if (facts.credits.length) pipeline.hincrby(key, "with_credits", 1);
            if (facts.companies.length) pipeline.hincrby(key, "with_companies", 1);
            if (facts.notes_text) pipeline.hincrby(key, "with_notes", 1);
            if (facts.reissue_format.length) pipeline.hincrby(key, "reissue_format", 1);
          }
        }
      } catch (err) {
        pipeline.hincrby(key, "failed", 1);
        this.pushError(
          pipeline,
          key,
          `${candidate.release_id}@${candidate.friend_id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      pipeline.hset(key, "updated_at", String(Date.now()));
      await pipeline.exec();
    }

    if (!this.mastersSkipped(request)) {
      const masterIds = await albumFactsRepository.listMissingMasters({
        friendId: request.friend_id,
        limit: request.master_limit,
      });
      await this.redis.hset(key, {
        phase: "masters",
        masters_total: String(masterIds.length),
        updated_at: String(Date.now()),
      });
      await fillMasterYears(masterIds, {
        delayMs: MASTER_REQUEST_DELAY_MS,
        ...this.deps.masters,
        onOutcome: async (_masterId, outcome, error) => {
          const pipeline = this.redis.pipeline();
          pipeline.hincrby(key, `masters_${outcome}`, 1);
          if (error) this.pushError(pipeline, key, error);
          pipeline.hset(key, "updated_at", String(Date.now()));
          await pipeline.exec();
        },
      });
    }
    // Last, recompute every original year in scope (#1338): the master years may
    // have arrived some other way (a \copy, an older run), and this is cheap.
    try {
      const updated = await withDbTransaction((client) =>
        albumFactsRepository.refreshOriginalYears(
          client,
          request.friend_id === undefined ? { all: true } : { friendId: request.friend_id },
        ),
      );
      await this.redis.hset(key, { original_years_updated: String(updated) });
    } catch (err) {
      const pipeline = this.redis.pipeline();
      this.pushError(
        pipeline,
        key,
        `original years: ${err instanceof Error ? err.message : String(err)}`,
      );
      await pipeline.exec();
    }
    await this.redis.hset(key, { phase: "done", updated_at: String(Date.now()) });
  }

  private pushError(pipeline: ChainableCommander, key: string, error: string) {
    pipeline.rpush(`${key}:errors`, error);
    pipeline.ltrim(`${key}:errors`, 0, MAX_ERRORS - 1);
    pipeline.expire(`${key}:errors`, RUN_TTL_SECONDS);
  }

  async getRun(runId: string): Promise<AlbumAboutBackfillRun | null> {
    const key = runKey(runId);
    const [stored, errors] = await Promise.all([
      this.redis.hgetall(key),
      this.redis.lrange(`${key}:errors`, 0, -1),
    ]);
    if (!stored || Object.keys(stored).length === 0) return null;
    const phase = stored.phase === "masters" || stored.phase === "done" ? stored.phase : "facts";
    const skipped = stored.masters_skipped;
    return {
      run_id: stored.run_id ?? runId,
      phase,
      total: toInt(stored.total),
      parsed: toInt(stored.parsed),
      unchanged: toInt(stored.unchanged),
      missing_files: toInt(stored.missing_files),
      failed: toInt(stored.failed),
      with_credits: toInt(stored.with_credits),
      with_companies: toInt(stored.with_companies),
      with_notes: toInt(stored.with_notes),
      reissue_format: toInt(stored.reissue_format),
      masters: {
        total: toInt(stored.masters_total),
        fetched: toInt(stored.masters_fetched),
        not_found: toInt(stored.masters_not_found),
        failed: toInt(stored.masters_failed),
        skipped: skipped === "no_token" || skipped === "disabled" ? skipped : null,
      },
      original_years_updated: toInt(stored.original_years_updated),
      errors,
      started_at: toInt(stored.started_at),
      updated_at: toInt(stored.updated_at),
      complete: phase === "done",
    };
  }
}

export const albumAboutBackfillService = new AlbumAboutBackfillService();
