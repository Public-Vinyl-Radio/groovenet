/**
 * Bandcamp lookup for wanted albums (#1397, epic #1383): an unofficial,
 * opt-in provider beside the Discogs prices.
 *
 * Opt-in per library (`library_settings.bandcamp_lookup`, off by default),
 * wanted albums only. A lookup searches Bandcamp's own search box for
 * "artist title", fetches the best few album pages and compares each one's
 * tracklist with the Discogs one (`lib/bandcamp/matching.ts`). Every request
 * goes through `BandcampHttp`: setting checked first, only Bandcamp hosts, one
 * request every few seconds, the project User-Agent.
 *
 * Triggers, never a page view: the hourly market job (`albumMarketService`) calls
 * `runBandcampRefresh` for albums whose result is older than
 * `BANDCAMP_REFRESH_DAYS` (7), and the album page's Refresh asks for one on
 * demand. A failure never touches the Discogs data: the row shows "unavailable".
 */
import type { AlbumBandcamp } from "@groovenet/contracts";
import { assessAlbum, canonicalUrl, rankCandidates } from "@/lib/bandcamp/matching";
import { parseAlbumPage, parseSearchResults, type BandcampAlbum } from "@/lib/bandcamp/parse";
import {
  albumBandcampRepository,
  type BandcampResult,
  type BandcampRow,
  type BandcampTarget,
} from "@/server/repositories/albumBandcampRepository";
import { albumMarketRepository } from "@/server/repositories/albumMarketRepository";
import { librarySettingsRepository } from "@/server/repositories/librarySettingsRepository";
import { BandcampDisabledError, BandcampHttp } from "@/server/services/bandcampHttp";

/** Albums one hourly run looks up at most: each costs up to four requests, four seconds apart. */
export const BANDCAMP_BATCH_SIZE = 10;
const DEFAULT_INTERVAL_DAYS = 7;

/** `BANDCAMP_REFRESH_DAYS`: days between lookups of one album; 7 unless set to a positive number. */
export function bandcampRefreshIntervalDays(raw = process.env.BANDCAMP_REFRESH_DAYS): number {
  const days = Number(raw);
  return Number.isFinite(days) && days > 0 ? days : DEFAULT_INTERVAL_DAYS;
}

/** The two things a lookup asks of Bandcamp; `BandcampHttp` in production. */
export type BandcampClient = Pick<BandcampHttp, "searchAlbums" | "albumPage">;

export type BandcampDeps = {
  /** Replaces the guarded client; tests only. */
  client?: BandcampClient;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const NO_MATCH: BandcampResult = {
  status: "none",
  confirmed: false,
  url: null,
  title: null,
  artist: null,
  label: null,
  packages_known: true,
  vinyl: [],
  digital: null,
};

const fromPage = (
  status: "matched" | "possible",
  page: BandcampAlbum,
  confirmed: boolean,
): BandcampResult => ({
  status,
  confirmed,
  url: page.url,
  title: page.title,
  artist: page.artist,
  label: page.label,
  packages_known: page.packages_known,
  vinyl: page.vinyl,
  digital: page.digital,
});

/** Discogs writes "Artist (2)" to tell two artists apart; Bandcamp doesn't. */
const searchText = (target: BandcampTarget) =>
  `${/^various(?: artists)?$/i.test(target.artist) ? "" : target.artist.replace(/\s*\(\d+\)/g, "")} ${target.title}`.trim();

/**
 * Find the album on Bandcamp. A confirmed page is read again instead of searched
 * for. Otherwise the best few candidates are fetched, best first, stopping at the
 * first `matched`; the best `possible` is kept if none is. A page that can't be
 * read is skipped, but when every page failed the error is thrown so the row
 * says "unavailable" rather than "none".
 */
export async function lookupAlbum(
  target: BandcampTarget,
  rejected: ReadonlySet<string>,
  client: BandcampClient,
): Promise<BandcampResult> {
  if (target.confirmed_url) {
    return fromPage("matched", parseAlbumPage(await client.albumPage(target.confirmed_url)), true);
  }
  const hits = parseSearchResults(await client.searchAlbums(searchText(target)));
  const candidates = rankCandidates(hits, target, rejected);
  let possible: BandcampResult | null = null;
  let failure: unknown = null;
  let read = 0;
  for (const candidate of candidates) {
    let page: BandcampAlbum;
    try {
      page = parseAlbumPage(await client.albumPage(candidate.url));
    } catch (error) {
      if ((error as { status?: number }).status === 429 || error instanceof BandcampDisabledError) {
        throw error;
      }
      failure ??= error;
      continue;
    }
    read += 1;
    // The page's own address may differ from the search hit (a redirect): honour a rejection of either.
    if (rejected.has(canonicalUrl(page.url))) continue;
    const { status } = assessAlbum(target, page);
    if (status === "matched") return fromPage("matched", page, false);
    if (status === "possible") possible ??= fromPage("possible", page, false);
  }
  if (possible) return possible;
  if (candidates.length > 0 && read === 0) throw failure;
  return NO_MATCH;
}

export type BandcampOutcome = "refreshed" | "skipped" | "rate_limited" | "failed";

/**
 * Look up one wanted album whose claim the caller holds. The setting is read
 * first, and again before each request: off means no request at all.
 */
export async function refreshAlbumBandcamp(
  ref: { release_id: string; friend_id: number },
  deps: BandcampDeps = {},
): Promise<BandcampOutcome> {
  const { release_id: releaseId, friend_id: friendId } = ref;
  const repo = albumBandcampRepository;
  const isEnabled = () => librarySettingsRepository.isBandcampLookupEnabled(friendId);
  if (!(await isEnabled())) {
    await repo.releaseClaim(releaseId, friendId);
    return "skipped";
  }
  const target = await repo.getTarget(releaseId, friendId);
  if (!target) {
    await repo.releaseClaim(releaseId, friendId);
    return "skipped";
  }
  const client = deps.client ?? new BandcampHttp({ isEnabled, sleep: deps.sleep, now: deps.now });
  try {
    const result = await lookupAlbum(target, await repo.listRejected(releaseId, friendId), client);
    await repo.saveResult(releaseId, friendId, result);
    return "refreshed";
  } catch (error) {
    if (error instanceof BandcampDisabledError) {
      await repo.releaseClaim(releaseId, friendId);
      return "skipped";
    }
    const rateLimited = (error as { status?: number }).status === 429;
    await repo.markFailed(
      releaseId,
      friendId,
      rateLimited ? "Bandcamp rate limit; will retry" : errorMessage(error),
    );
    return rateLimited ? "rate_limited" : "failed";
  }
}

export type BandcampRunResult = { refreshed: number; failed: number; stoppedByRateLimit: boolean };

/**
 * One pass of the job: due wanted albums in libraries that switched the lookup
 * on, oldest first. No request when no library has the setting on (the due
 * list is empty), and a rate limit that outlasts the retries ends the pass.
 */
export async function runBandcampRefresh(deps: BandcampDeps = {}): Promise<BandcampRunResult> {
  const result: BandcampRunResult = { refreshed: 0, failed: 0, stoppedByRateLimit: false };
  const due = await albumBandcampRepository.listDue(
    bandcampRefreshIntervalDays(),
    BANDCAMP_BATCH_SIZE,
  );
  for (const ref of due) {
    if (!(await albumBandcampRepository.claimRefresh(ref.release_id, ref.friend_id))) continue;
    const outcome = await refreshAlbumBandcamp(ref, deps);
    if (outcome === "refreshed") result.refreshed += 1;
    else if (outcome === "failed") result.failed += 1;
    else if (outcome === "rate_limited") {
      result.failed += 1;
      result.stoppedByRateLimit = true;
      break;
    }
  }
  return result;
}

export type BandcampRequestResult =
  { kind: "queued" | "already_running" } | { kind: "not_found" | "not_wanted" | "disabled" };

/**
 * The Bandcamp row's Refresh: claims the album and looks it up in the
 * background, so the response is immediate and the panel polls for the result.
 */
export async function requestBandcampRefresh(
  releaseId: string,
  friendId: number,
  deps: BandcampDeps = {},
): Promise<BandcampRequestResult> {
  const ownership = await albumMarketRepository.getOwnership(releaseId, friendId);
  if (ownership === null) return { kind: "not_found" };
  if (ownership !== "wanted") return { kind: "not_wanted" };
  if (!(await librarySettingsRepository.isBandcampLookupEnabled(friendId))) {
    return { kind: "disabled" };
  }
  if (!(await albumBandcampRepository.claimRefresh(releaseId, friendId))) {
    return { kind: "already_running" };
  }
  void refreshAlbumBandcamp({ release_id: releaseId, friend_id: friendId }, deps).catch((error) =>
    console.error("[album-bandcamp] refresh failed:", errorMessage(error)),
  );
  return { kind: "queued" };
}

export type BandcampDecisionResult =
  | { kind: "ok"; bandcamp: AlbumBandcamp }
  | { kind: "not_found" | "not_wanted" | "disabled" | "no_match" };

/** The owner confirms or rejects the album's Bandcamp match. */
export async function decideBandcampMatch(
  releaseId: string,
  friendId: number,
  decision: "confirm" | "reject",
): Promise<BandcampDecisionResult> {
  const ownership = await albumMarketRepository.getOwnership(releaseId, friendId);
  if (ownership === null) return { kind: "not_found" };
  if (ownership !== "wanted") return { kind: "not_wanted" };
  if (!(await librarySettingsRepository.isBandcampLookupEnabled(friendId))) {
    return { kind: "disabled" };
  }
  const changed =
    decision === "confirm"
      ? await albumBandcampRepository.confirm(releaseId, friendId)
      : await albumBandcampRepository.reject(releaseId, friendId);
  return changed
    ? { kind: "ok", bandcamp: await getAlbumBandcamp(releaseId, friendId, true) }
    : { kind: "no_match" };
}

/** The Bandcamp row for one album: stored data only, never a request. */
export async function getAlbumBandcamp(
  releaseId: string,
  friendId: number,
  wanted: boolean,
): Promise<AlbumBandcamp> {
  const enabled = await librarySettingsRepository.isBandcampLookupEnabled(friendId);
  const row = enabled && wanted ? await albumBandcampRepository.getRow(releaseId, friendId) : null;
  return buildAlbumBandcamp({ enabled, row });
}

/** Shape a stored result into the panel's row. Pure. */
export function buildAlbumBandcamp(input: {
  enabled: boolean;
  row: BandcampRow | null;
}): AlbumBandcamp {
  const { enabled, row } = input;
  const empty = {
    url: null,
    title: null,
    artist: null,
    label: null,
    confirmed: false,
    packages_known: true,
    vinyl: [],
    digital: null,
    vinyl_in_stock: false,
  };
  const base = {
    enabled,
    refreshing: row?.refreshing ?? false,
    checked_at: row?.checked_at ? row.checked_at.toISOString() : null,
  };
  if (!row) return { ...base, ...empty, state: "not_checked" };
  if (row.failed) return { ...base, ...empty, state: "unavailable" };
  if (row.status === null) return { ...base, ...empty, state: "not_checked" };
  if (row.status === "none") return { ...base, ...empty, state: "none" };
  if (row.status === "possible") {
    return {
      ...base,
      ...empty,
      state: "possible",
      url: row.url,
      title: row.title,
      artist: row.artist,
      label: row.label,
    };
  }
  return {
    ...base,
    state: "matched",
    url: row.url,
    title: row.title,
    artist: row.artist,
    label: row.label,
    confirmed: row.confirmed,
    packages_known: row.packages_known,
    vinyl: row.vinyl,
    digital: row.digital,
    vinyl_in_stock: row.vinyl_in_stock,
  };
}

/** Which wanted albums in a page of hits get the "On Bandcamp" badge, keyed `release_id:friend_id`. */
export async function getBandcampBadges(
  hits: ReadonlyArray<{ release_id?: unknown; friend_id?: unknown; ownership?: unknown }>,
): Promise<Set<string>> {
  const refs = hits
    .filter(
      (h): h is { release_id: string; friend_id: number; ownership: string } =>
        h.ownership === "wanted" &&
        typeof h.release_id === "string" &&
        typeof h.friend_id === "number",
    )
    .map((h) => ({ release_id: h.release_id, friend_id: h.friend_id }));
  return albumBandcampRepository.getBadges(refs);
}
