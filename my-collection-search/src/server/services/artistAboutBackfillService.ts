import { randomUUID } from "crypto";
import type { ArtistAboutBackfillRequest, ArtistAboutBackfillRun } from "@groovenet/contracts";
import { getRedisConnection } from "@/lib/redis";
import {
  artistProfileRepository,
  type ArtistProfileCandidate,
} from "@/server/repositories/artistProfileRepository";
import { hasDiscogsToken, getArtistDetails } from "./discogsApiClient";
import { isArtistPlaceholder, parseArtistProfile } from "@/lib/discogs/artistProfile";
import { ArtistProfileError, storeArtistImage } from "./artistProfileService";

const LOCK = "artistabout:lock";
const key = (id: string) => `artistabout:run:${id}`;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export class ArtistAboutBackfillService {
  private redis = getRedisConnection();
  constructor(
    private deps = { fetchArtist: getArtistDetails, storeImage: storeArtistImage, sleep },
  ) {}
  async start(request: ArtistAboutBackfillRequest = {}): Promise<ArtistAboutBackfillRun> {
    const id = randomUUID();
    if (!(await this.redis.set(LOCK, id, "EX", 120, "NX")))
      throw new ArtistProfileError("An artist backfill is already running", 409);
    try {
      const candidates = await artistProfileRepository.candidates(request.friend_id, request.limit);
      const run: ArtistAboutBackfillRun = {
        run_id: id,
        total: candidates.length,
        fetched: 0,
        failed: 0,
        with_bio: 0,
        with_image: 0,
        errors: [],
        complete: false,
      };
      await this.save(run);
      void this.execute(run, candidates).catch((error) =>
        console.error("Artist backfill aborted", error),
      );
      return run;
    } catch (error) {
      await this.release(id);
      throw error;
    }
  }
  private async save(run: ArtistAboutBackfillRun) {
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
  /** Saved per artist: restart with the same scope to resume; even empty/404 results are skipped. */
  async execute(
    initial: ArtistAboutBackfillRun,
    candidates: ArtistProfileCandidate[],
  ): Promise<void> {
    const run = { ...initial, errors: [...initial.errors] };
    // Keep the lease during Retry-After waits and image processing, across Next processes.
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
          // Recheck after candidate selection, and preserve manual fields in the upsert.
          if ((await artistProfileRepository.get(artist.id))?.fetched_at) continue;
          await this.deps.sleep(hasDiscogsToken() ? 1100 : 2500);
          const payload = await this.deps.fetchArtist(artist.discogs_artist_id);
          const parsed = parseArtistProfile(payload ?? {});
          let image: string | null = null;
          const current = await artistProfileRepository.get(artist.id);
          if (parsed.image && current?.image_source !== "manual") {
            const response = await fetch(parsed.image, {
              redirect: "error",
              signal: AbortSignal.timeout(15000),
            });
            if (!response.ok) throw new Error(`Artist image HTTP ${response.status}`);
            if (Number(response.headers.get("content-length")) > 5 * 1024 * 1024)
              throw new Error("Artist image exceeds 5MB");
            const reader = response.body?.getReader();
            if (!reader) throw new Error("Empty artist image response");
            const chunks: Uint8Array[] = [];
            let length = 0;
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                length += value.length;
                if (length > 5 * 1024 * 1024) throw new Error("Artist image exceeds 5MB");
                chunks.push(value);
              }
            } finally {
              await reader.cancel();
            }
            image = await this.deps.storeImage(Buffer.concat(chunks));
          }
          await artistProfileRepository.saveFetched(artist.id, payload, parsed.bio, image);
          run.fetched++;
          if (parsed.bio) run.with_bio++;
          if (image) run.with_image++;
        } catch (error) {
          run.failed++;
          if (run.errors.length < 50)
            run.errors.push(
              `${artist.id}: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        await this.save(run);
      }
    } catch (error) {
      run.failed++;
      run.errors.push(error instanceof Error ? error.message : String(error));
    } finally {
      clearInterval(renew);
      run.complete = true;
      await this.save(run);
      await this.release(run.run_id);
    }
  }
  async getRun(id: string): Promise<ArtistAboutBackfillRun | null> {
    const data = await this.redis.get(key(id));
    if (!data) return null;
    const run: ArtistAboutBackfillRun = JSON.parse(data);
    if (!run.complete && (await this.redis.get(LOCK)) !== id) {
      return {
        ...run,
        complete: true,
        failed: run.failed + 1,
        errors: [...run.errors, "Run interrupted; start a new backfill to resume missing artists"],
      };
    }
    return run;
  }
}
export const artistAboutBackfillService = new ArtistAboutBackfillService();
