import { randomUUID } from "crypto";
import type { AlbumContextBackfillRequest, AlbumContextBackfillRun } from "@groovenet/contracts";
import { getRedisConnection } from "@/lib/redis";
import { artistOpenDataRepository } from "@/server/repositories/artistOpenDataRepository";
import {
  albumOpenDataRepository,
  type AlbumContextCandidate,
} from "@/server/repositories/albumOpenDataRepository";
import { matchAlbumContext, type DiscographyCache } from "./albumContextService";
import { AlbumContextError } from "./albumOpenDataService";
import { OpenDataDisabledError, OpenDataHttp } from "./openDataHttp";
import {
  OPEN_DATA_OFF_MESSAGE,
  acquireOpenDataLease,
  holdsOpenDataLease,
  keepOpenDataLease,
  releaseOpenDataLease,
} from "./openDataLease";

const key = (id: string) => `albumcontext:run:${id}`;

type Deps = {
  repo: Pick<
    typeof albumOpenDataRepository,
    "candidates" | "countWithoutArtist" | "isFresh" | "save" | "keyFor"
  >;
  isEnabled: () => Promise<boolean>;
  match: typeof matchAlbumContext;
  http: () => OpenDataHttp;
};
const isEnabled = () => artistOpenDataRepository.isEnabled();
const defaultDeps: Deps = {
  repo: albumOpenDataRepository,
  isEnabled,
  match: matchAlbumContext,
  http: () => new OpenDataHttp({ isEnabled }),
};

/**
 * Explicit, opt-in backfill of album context (#1371), the artist backfill's
 * shape (#1333): one open-data run at a time under the shared Redis lease,
 * scoped by library, capped by `limit`, saved per album work so a rerun
 * resumes, re-matching after 180 days. Only albums whose artist already has a
 * confident Wikidata item are matched; the rest are counted and left for a
 * run after the artist backfill. Refuses to start, or stops, while the
 * open-data setting is off.
 */
export class AlbumContextBackfillService {
  private redis = getRedisConnection();
  constructor(private deps: Deps = defaultDeps) {}

  async start(request: AlbumContextBackfillRequest = {}): Promise<AlbumContextBackfillRun> {
    if (!(await this.deps.isEnabled())) throw new AlbumContextError(OPEN_DATA_OFF_MESSAGE, 409);
    const id = randomUUID();
    if (!(await acquireOpenDataLease(this.redis, id)))
      throw new AlbumContextError("An open-data backfill is already running", 409);
    try {
      const scope = { friendId: request.friend_id, releaseId: request.release_id };
      if (
        request.release_id !== undefined &&
        (await this.deps.repo.keyFor(request.release_id, request.friend_id!)) === undefined
      )
        throw new AlbumContextError("Album not found", 404);
      const [candidates, skipped] = await Promise.all([
        this.deps.repo.candidates({ ...scope, limit: request.limit }),
        this.deps.repo.countWithoutArtist(scope),
      ]);
      const run: AlbumContextBackfillRun = {
        run_id: id,
        total: candidates.length,
        processed: 0,
        matched: 0,
        unconfirmed: 0,
        no_match: 0,
        with_summary: 0,
        skipped_no_artist: skipped,
        failed: 0,
        requests: 0,
        errors: [],
        complete: false,
      };
      await this.save(run);
      void this.execute(run, candidates, request.release_id !== undefined).catch((error) =>
        console.error("Album open-data backfill aborted", error),
      );
      return run;
    } catch (error) {
      await releaseOpenDataLease(this.redis, id);
      throw error;
    }
  }
  private async save(run: AlbumContextBackfillRun) {
    await this.redis.set(key(run.run_id), JSON.stringify(run), "EX", 86400);
  }
  async execute(
    initial: AlbumContextBackfillRun,
    candidates: AlbumContextCandidate[],
    /** A one-album refresh re-matches even a fresh work. */
    force = false,
  ): Promise<void> {
    const run = { ...initial, errors: [...initial.errors] };
    const http = this.deps.http();
    const discographies: DiscographyCache = new Map();
    const lease = keepOpenDataLease(this.redis, run.run_id);
    try {
      for (const album of candidates) {
        if (await lease.lost()) throw new Error("Backfill lease lost");
        try {
          if (!force && (await this.deps.repo.isFresh(album.key))) continue;
          const result = await this.deps.match(album, http, discographies);
          await this.deps.repo.save(album.key, {
            status: result.status,
            ids: result.ids,
            summary: result.summary,
          });
          run.processed++;
          run[result.status]++;
          if (result.summary) run.with_summary++;
        } catch (error) {
          if (error instanceof OpenDataDisabledError) throw error;
          run.failed++;
          if (run.errors.length < 50)
            run.errors.push(
              `${album.key.kind} ${album.key.id}: ${error instanceof Error ? error.message : String(error)}`,
            );
        } finally {
          run.requests = http.requests;
        }
        await this.save(run);
      }
    } catch (error) {
      run.failed++;
      run.errors.push(
        error instanceof OpenDataDisabledError
          ? "Open data sources were turned off; stopped"
          : error instanceof Error
            ? error.message
            : String(error),
      );
    } finally {
      lease.stop();
      run.requests = http.requests;
      run.complete = true;
      await this.save(run);
      await releaseOpenDataLease(this.redis, run.run_id);
    }
  }
  async getRun(id: string): Promise<AlbumContextBackfillRun | null> {
    const data = await this.redis.get(key(id));
    if (!data) return null;
    const run: AlbumContextBackfillRun = JSON.parse(data);
    if (!run.complete && !(await holdsOpenDataLease(this.redis, id))) {
      return {
        ...run,
        complete: true,
        failed: run.failed + 1,
        errors: [...run.errors, "Run interrupted; start a new backfill to resume"],
      };
    }
    return run;
  }
}
export const albumContextBackfillService = new AlbumContextBackfillService();
