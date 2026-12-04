import { randomUUID } from "crypto";
import type {
  AlbumFactsBackfillEstimate,
  AlbumFactsBackfillRequest,
  AlbumFactsBackfillRun,
} from "@groovenet/contracts";
import { getRedisConnection } from "@/lib/redis";
import {
  albumExtractedFactsRepository,
  type AlbumFactCandidate,
} from "@/server/repositories/albumExtractedFactsRepository";
import { hasNoText, inputHash } from "@/lib/localModel/albumFactPrompt";
import {
  AlbumFactsError,
  LOCAL_MODEL_OFF_MESSAGE,
  extractAlbumFacts,
  isUnchanged,
} from "./albumExtractedFactsService";
import { LocalModelUnavailableError, OllamaClient, type OllamaModelInfo } from "./ollamaClient";
import {
  acquireOpenDataLease,
  holdsOpenDataLease,
  keepOpenDataLease,
  releaseOpenDataLease,
} from "./openDataLease";

const key = (id: string) => `albumfacts:run:${id}`;
/** Its own lock: a model run sends nothing outside, so it may overlap an open-data run. */
export const ALBUM_FACTS_LOCK = "albumfacts:lock";

type Deps = {
  repo: Pick<typeof albumExtractedFactsRepository, "candidates" | "keyFor" | "save" | "timing">;
  isEnabled: () => Promise<boolean>;
  client: () => Pick<OllamaClient, "chat" | "modelInfo" | "model">;
};
const defaultDeps: Deps = {
  repo: albumExtractedFactsRepository,
  isEnabled: () => albumExtractedFactsRepository.isEnabled(),
  client: () => new OllamaClient(),
};

/** Albums the run would send to the model: text whose inputs changed, or `force`. */
export function pendingCandidates(
  candidates: AlbumFactCandidate[],
  info: Pick<OllamaModelInfo, "digest">,
  force = false,
): AlbumFactCandidate[] {
  return candidates.filter((c) => {
    if (hasNoText(c.inputs))
      return !(c.previous?.status === "no_input" && c.previous.input_hash === inputHash(c.inputs));
    return force || !isUnchanged(c, info);
  });
}

/**
 * The explicit, opt-in extraction backfill (#1334), in the open-data
 * backfills' shape (#1333, #1371): one run at a time under a Redis lease,
 * scoped by library, capped by `limit`, saved per album so a rerun resumes, and
 * skipping albums whose inputs, model and prompt are unchanged. Refuses to
 * start, and stops, while the setting is off; stops if Ollama goes away.
 */
export class AlbumFactsBackfillService {
  private redis = getRedisConnection();
  constructor(private deps: Deps = defaultDeps) {}

  private async prepare(request: AlbumFactsBackfillRequest) {
    if (!(await this.deps.isEnabled())) throw new AlbumFactsError(LOCAL_MODEL_OFF_MESSAGE, 409);
    if (
      request.release_id !== undefined &&
      (await this.deps.repo.keyFor(request.release_id, request.friend_id!)) === undefined
    )
      throw new AlbumFactsError("Album not found", 404);
    const client = this.deps.client();
    let info: OllamaModelInfo;
    try {
      info = await client.modelInfo();
    } catch (error) {
      if (error instanceof LocalModelUnavailableError)
        throw new AlbumFactsError(error.message, 409);
      throw error;
    }
    const all = await this.deps.repo.candidates({
      friendId: request.friend_id,
      releaseId: request.release_id,
    });
    const pending = pendingCandidates(all, info, request.force).slice(0, request.limit);
    return { client, info, pending };
  }

  /** What a run would do and how long it should take, from measured timings. Calls no model. */
  async estimate(request: AlbumFactsBackfillRequest = {}): Promise<AlbumFactsBackfillEstimate> {
    const { info, pending } = await this.prepare(request);
    const timing = await this.deps.repo.timing(info.model);
    const withText = pending.filter((c) => !hasNoText(c.inputs)).length;
    return {
      pending: pending.length,
      model: info.model,
      ms_per_album: timing.ms,
      measured_albums: timing.n,
      estimated_seconds: timing.ms === null ? null : Math.round((timing.ms * withText) / 1000),
    };
  }

  async start(request: AlbumFactsBackfillRequest = {}): Promise<AlbumFactsBackfillRun> {
    const id = randomUUID();
    if (!(await acquireOpenDataLease(this.redis, id, ALBUM_FACTS_LOCK)))
      throw new AlbumFactsError("A fact extraction backfill is already running", 409);
    try {
      const { client, info, pending } = await this.prepare(request);
      const run: AlbumFactsBackfillRun = {
        run_id: id,
        model: info.model,
        total: pending.length,
        processed: 0,
        unchanged: 0,
        extracted: 0,
        no_input: 0,
        facts: 0,
        dropped: 0,
        failed: 0,
        ms_per_album: null,
        errors: [],
        complete: false,
      };
      await this.save(run);
      void this.execute(run, pending, client, info, request.force === true).catch((error) =>
        console.error("Album fact extraction backfill aborted", error),
      );
      return run;
    } catch (error) {
      await releaseOpenDataLease(this.redis, id, ALBUM_FACTS_LOCK);
      throw error;
    }
  }
  private async save(run: AlbumFactsBackfillRun) {
    await this.redis.set(key(run.run_id), JSON.stringify(run), "EX", 86400);
  }

  async execute(
    initial: AlbumFactsBackfillRun,
    candidates: AlbumFactCandidate[],
    client: Pick<OllamaClient, "chat">,
    info: OllamaModelInfo,
    force = false,
  ): Promise<void> {
    const run = { ...initial, errors: [...initial.errors] };
    const lease = keepOpenDataLease(this.redis, run.run_id, ALBUM_FACTS_LOCK);
    let modelMs = 0;
    let timed = 0;
    try {
      for (const album of candidates) {
        if (await lease.lost()) throw new Error("Backfill lease lost");
        if (!(await this.deps.isEnabled()))
          throw new AlbumFactsError("Local-model extraction was turned off; stopped", 409);
        try {
          const outcome = await extractAlbumFacts(album, client, info, this.deps.repo, force);
          run.processed++;
          if (outcome.kind === "unchanged") run.unchanged++;
          else if (outcome.kind === "no_input") run.no_input++;
          else {
            modelMs += outcome.duration_ms;
            timed++;
            run.ms_per_album = Math.round(modelMs / timed);
            if (outcome.kind === "extracted") {
              run.extracted++;
              run.facts += outcome.facts;
              run.dropped += outcome.dropped;
            } else {
              run.failed++;
              if (run.errors.length < 50)
                run.errors.push(`release ${album.release_id}: ${outcome.error}`);
            }
          }
        } catch (error) {
          if (error instanceof LocalModelUnavailableError) throw error;
          run.failed++;
          if (run.errors.length < 50)
            run.errors.push(
              `release ${album.release_id}: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        await this.save(run);
      }
    } catch (error) {
      run.failed++;
      run.errors.push(error instanceof Error ? error.message : String(error));
    } finally {
      lease.stop();
      run.complete = true;
      await this.save(run);
      await releaseOpenDataLease(this.redis, run.run_id, ALBUM_FACTS_LOCK);
    }
  }

  async getRun(id: string): Promise<AlbumFactsBackfillRun | null> {
    const data = await this.redis.get(key(id));
    if (!data) return null;
    const run: AlbumFactsBackfillRun = JSON.parse(data);
    if (!run.complete && !(await holdsOpenDataLease(this.redis, id, ALBUM_FACTS_LOCK))) {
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
export const albumFactsBackfillService = new AlbumFactsBackfillService();
