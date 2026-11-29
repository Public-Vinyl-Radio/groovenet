import type { PoolClient } from "pg";
import { dbPool } from "@/lib/serverDb";
import { parseReleaseFacts, releaseFactsHash } from "@/lib/discogs/releaseFacts";
import {
  albumFactsRepository,
  type FactsWriteOutcome,
} from "@/server/repositories/albumFactsRepository";
import { getMasterYear } from "@/server/services/discogsApiClient";

type Queryable = Pick<PoolClient, "query">;

/** One request a second, under Discogs' 60 a minute for an authenticated client. */
export const MASTER_REQUEST_DELAY_MS = 1100;

/** Parse a saved release and store its facts on the album. Idempotent; see `writeFacts`. */
export async function writeReleaseFacts(
  db: Queryable,
  releaseId: string,
  friendId: number,
  release: unknown,
  options: { force?: boolean } = {},
): Promise<{ outcome: FactsWriteOutcome; facts: ReturnType<typeof parseReleaseFacts> }> {
  const facts = parseReleaseFacts(release);
  const outcome = await albumFactsRepository.writeFacts(
    db,
    releaseId,
    friendId,
    facts,
    releaseFactsHash(facts),
    options,
  );
  return { outcome, facts };
}

export type MasterOutcome = "fetched" | "not_found" | "failed";

export type FillMasterYearsOptions = {
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  fetchMaster?: typeof getMasterYear;
  /** Called after each master, so a caller can count and report as it goes. */
  onOutcome?: (masterId: number, outcome: MasterOutcome, error?: string) => Promise<void> | void;
  /** Throws to stop between masters (an import that lost its lease). */
  ensureActive?: () => void;
};

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Fetch and store the year of each master, one request per `delayMs`. Each
 * result is saved as it arrives, so a run that stops part-way resumes from the
 * masters still missing; a 404 is stored as `not_found` and never asked again;
 * any other failure stores nothing, so the next run retries it.
 */
export async function fillMasterYears(
  masterIds: number[],
  {
    delayMs = MASTER_REQUEST_DELAY_MS,
    sleep = wait,
    fetchMaster = getMasterYear,
    onOutcome,
    ensureActive,
  }: FillMasterYearsOptions = {},
): Promise<Record<MasterOutcome, number>> {
  const counts: Record<MasterOutcome, number> = { fetched: 0, not_found: 0, failed: 0 };
  for (const [index, masterId] of masterIds.entries()) {
    ensureActive?.();
    if (index > 0) await sleep(delayMs);
    let outcome: MasterOutcome;
    let error: string | undefined;
    try {
      const result = await fetchMaster(masterId, { sleep });
      if (result.found) {
        await albumFactsRepository.saveMaster(masterId, result.year, "found");
        // Every album on this master, in every library, takes the year (#1338).
        await albumFactsRepository.refreshOriginalYears(dbPool, { masterIds: [masterId] });
        outcome = "fetched";
      } else {
        await albumFactsRepository.saveMaster(masterId, null, "not_found");
        outcome = "not_found";
      }
    } catch (err) {
      outcome = "failed";
      error = `master ${masterId}: ${err instanceof Error ? err.message : String(err)}`;
    }
    counts[outcome] += 1;
    await onOutcome?.(masterId, outcome, error);
  }
  return counts;
}
