import { randomUUID } from "crypto";
import type { ArtistContextBackfillRequest, ArtistContextBackfillRun } from "@groovenet/contracts";
import { getRedisConnection } from "@/lib/redis";
import { isArtistPlaceholder } from "@/lib/discogs/artistProfile";
import {
  artistOpenDataRepository,
  type ArtistContextCandidate,
} from "@/server/repositories/artistOpenDataRepository";
import { matchArtistContext } from "./artistContextService";
import { ArtistProfileError, requireProfileArtist, storeArtistImage } from "./artistProfileService";
import { OpenDataDisabledError, OpenDataHttp } from "./openDataHttp";

const LOCK = "artistcontext:lock";
const key = (id: string) => `artistcontext:run:${id}`;
export const OPEN_DATA_OFF_MESSAGE =
  "Open data sources are off. Turn them on in Settings → Open data first.";

type Deps = {
  repo: Pick<typeof artistOpenDataRepository, "isEnabled" | "candidates" | "isFresh" | "save">;
  match: typeof matchArtistContext;
  storeImage: typeof storeArtistImage;
  http: () => OpenDataHttp;
  findArtist: (slug: string) => Promise<{ id: number }>;
};
const defaultDeps: Deps = {
  repo: artistOpenDataRepository,
  match: matchArtistContext,
  storeImage: storeArtistImage,
  findArtist: requireProfileArtist,
  http: () => new OpenDataHttp({ isEnabled: () => artistOpenDataRepository.isEnabled() }),
};

/**
 * Explicit, opt-in backfill of artist context from open sources (#1333), shaped
 * like the Discogs about-backfill (#1066): one run at a time under a Redis
 * lease, scoped by library, capped by `limit`, saved per artist so a rerun
 * resumes. It picks artists never matched or matched more than 180 days ago,
 * and refuses to start, or stops, while the open-data setting is off.
 */
export class ArtistContextBackfillService {
  private redis = getRedisConnection();
  constructor(private deps: Deps = defaultDeps) {}

  async start(request: ArtistContextBackfillRequest = {}): Promise<ArtistContextBackfillRun> {
    if (!(await this.deps.repo.isEnabled()))
      throw new ArtistProfileError(OPEN_DATA_OFF_MESSAGE, 409);
    const id = randomUUID();
    if (!(await this.redis.set(LOCK, id, "EX", 120, "NX")))
      throw new ArtistProfileError("An open-data backfill is already running", 409);
    try {
      const artistId = request.artist ? (await this.deps.findArtist(request.artist)).id : undefined;
      const candidates = await this.deps.repo.candidates(
        request.friend_id,
        request.limit,
        undefined,
        artistId,
      );
      const run: ArtistContextBackfillRun = {
        run_id: id,
        total: candidates.length,
        processed: 0,
        matched: 0,
        unconfirmed: 0,
        no_match: 0,
        with_summary: 0,
        with_image: 0,
        images_skipped: 0,
        failed: 0,
        requests: 0,
        errors: [],
        complete: false,
      };
      await this.save(run);
      void this.execute(run, candidates, artistId !== undefined).catch((error) =>
        console.error("Open-data backfill aborted", error),
      );
      return run;
    } catch (error) {
      await this.release(id);
      throw error;
    }
  }
  private async save(run: ArtistContextBackfillRun) {
    await this.redis.set(key(run.run_id), JSON.stringify(run), "EX", 86400);
  }
  private async release(id: string) {
    await this.redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      LOCK,
      id,
    );
  }
  async execute(
    initial: ArtistContextBackfillRun,
    candidates: ArtistContextCandidate[],
    /** A one-artist refresh re-matches even a fresh artist. */
    force = false,
  ): Promise<void> {
    const run = { ...initial, errors: [...initial.errors] };
    const http = this.deps.http();
    let leaseLost = false;
    const renew = setInterval(() => {
      void this.redis
        .eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('expire', KEYS[1], 120) else return 0 end",
          1,
          LOCK,
          run.run_id,
        )
        .then((renewed) => {
          if (renewed !== 1) leaseLost = true;
        })
        .catch(() => {
          leaseLost = true;
        });
    }, 30000);
    try {
      for (const artist of candidates) {
        if (isArtistPlaceholder(artist)) continue;
        if (leaseLost || (await this.redis.get(LOCK)) !== run.run_id)
          throw new Error("Backfill lease lost");
        try {
          if (!force && (await this.deps.repo.isFresh(artist.id))) continue;
          const result = await this.deps.match(artist, http);
          let image = null;
          if (result.image) {
            const { download_url, ...attribution } = result.image;
            const url = await this.deps.storeImage(await http.image(download_url));
            image = { ...attribution, url };
          }
          await this.deps.repo.save(artist.id, {
            status: result.status,
            ids: result.ids,
            summary: result.summary,
            image,
          });
          run.processed++;
          if (result.status === "matched") run.matched++;
          else if (result.status === "unconfirmed") run.unconfirmed++;
          else run.no_match++;
          if (result.summary) run.with_summary++;
          if (image) run.with_image++;
          if (result.image_skipped) run.images_skipped++;
        } catch (error) {
          if (error instanceof OpenDataDisabledError) throw error;
          run.failed++;
          if (run.errors.length < 50)
            run.errors.push(
              `${artist.id}: ${error instanceof Error ? error.message : String(error)}`,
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
      clearInterval(renew);
      run.requests = http.requests;
      run.complete = true;
      await this.save(run);
      await this.release(run.run_id);
    }
  }
  async getRun(id: string): Promise<ArtistContextBackfillRun | null> {
    const data = await this.redis.get(key(id));
    if (!data) return null;
    const run: ArtistContextBackfillRun = JSON.parse(data);
    if (!run.complete && (await this.redis.get(LOCK)) !== id) {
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
export const artistContextBackfillService = new ArtistContextBackfillService();
