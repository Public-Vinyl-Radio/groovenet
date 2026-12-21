import type { DiscogsReleaseDetails } from "@/types/discogs";
import { http } from "@/services/http";
import { outboundFetch } from "@/server/telemetry/outbound";
export type {
  DiscogsArtist,
  DiscogsLabel,
  DiscogsCompany,
  DiscogsFormat,
  DiscogsCommunity,
  DiscogsIdentifier,
  DiscogsApiTrack,
  DiscogsVideo,
  DiscogsExtraArtist,
  DiscogsImage,
  DiscogsReleaseDetails,
} from "@/types/discogs";

import type { DiscogsArtistPayload } from "@/lib/discogs/artistProfile";

/** A named operation for telemetry (#1517): the URL's shape, never its IDs. */
export function discogsOp(url: string, method = "GET"): string {
  const path = new URL(url).pathname;
  const verb = method.toUpperCase();
  if (/^\/releases\/[^/]+$/.test(path)) return "release.get";
  if (/^\/masters\/[^/]+\/versions$/.test(path)) return "master.versions";
  if (/^\/masters\/[^/]+$/.test(path)) return "master.get";
  if (/^\/artists\/[^/]+\/releases$/.test(path)) return "artist.releases";
  if (/^\/artists\/[^/]+$/.test(path)) return "artist.get";
  if (/^\/users\/[^/]+\/wants$/.test(path)) return "wantlist.page";
  if (/^\/users\/[^/]+\/wants\/[^/]+$/.test(path))
    return verb === "DELETE" ? "wantlist.delete" : "wantlist.put";
  if (/^\/users\/[^/]+\/collection\/folders\/[^/]+\/releases$/.test(path)) return "collection.page";
  if (/^\/users\/[^/]+\/collection\/folders\/[^/]+$/.test(path)) return "collection.folder";
  // Told apart so a 404 on one is not mistaken for the other (#1558).
  if (/^\/marketplace\/stats\/[^/]+$/.test(path)) return "marketplace.stats";
  if (/^\/marketplace\/price_suggestions\/[^/]+$/.test(path))
    return "marketplace.price_suggestions";
  if (path.startsWith("/marketplace/")) return "marketplace.get";
  return "other";
}

/** `http` for the Discogs API, with an outbound telemetry event per call. */
const discogsHttp = <T>(
  url: string,
  init: RequestInit = {},
  expectedStatuses?: readonly number[],
): Promise<T> =>
  http<T>(url, init, (input, requestInit) =>
    outboundFetch(
      { provider: "discogs", op: discogsOp(url, requestInit?.method), expectedStatuses },
      input,
      requestInit,
    ),
  );

const DISCOGS_USER_TOKEN = process.env.DISCOGS_USER_TOKEN;
const FOLDER_ID = process.env.DISCOGS_FOLDER_ID || 0; // 0 means "All" folder

type DiscogsCollectionPage = {
  releases: Array<{
    basic_information: { id: number };
    date_added?: string;
  }>;
  pagination: { page: number; pages: number };
};

export async function getCollectionPage(username: string, page: number = 1, perPage = 100) {
  const urlBase = `https://api.discogs.com/users/${username}/collection/folders/${FOLDER_ID}/releases`;
  const url = `${urlBase}?page=${page}&per_page=${perPage}`;
  return await discogsHttp<DiscogsCollectionPage>(url, {
    headers: { Authorization: `Discogs token=${DISCOGS_USER_TOKEN}` },
  });
}

/** One entry of a Discogs wantlist (`GET /users/{username}/wants`). */
export type DiscogsWant = {
  id: number;
  date_added?: string;
  /** 1–5; 0 means no rating. */
  rating?: number;
  notes?: string | null;
  basic_information: { id: number; master_id?: number | null; title?: string };
};

export type DiscogsWantlistPage = {
  wants: DiscogsWant[];
  pagination: { page: number; pages: number; items?: number };
};

/** Waits before each retry of a rate-limited (429) release fetch, when Discogs sends no Retry-After. */
export const RELEASE_RETRY_BACKOFF_MS = [5_000, 10_000, 20_000];
/** The longest Retry-After honoured, so an absurd value can't stall a sync. */
const MAX_RETRY_AFTER_MS = 60_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Retry-After in milliseconds, when it is a number of seconds. */
function retryAfterMs(headers: Headers | undefined): number | null {
  const value = headers?.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
}

/** Request a Discogs API URL, retrying a 429 like `getReleaseDetails` documents. */
async function requestWithRetry<T>(
  url: string,
  init: RequestInit,
  sleep: (ms: number) => Promise<void>,
  expectedStatuses?: readonly number[],
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await discogsHttp<T>(
        url,
        {
          ...init,
          headers: {
            ...(DISCOGS_USER_TOKEN ? { Authorization: `Discogs token=${DISCOGS_USER_TOKEN}` } : {}),
            ...(init.headers as Record<string, string> | undefined),
          },
        },
        expectedStatuses,
      );
    } catch (error) {
      const { status, headers } = error as { status?: number; headers?: Headers };
      if (status !== 429 || attempt >= RELEASE_RETRY_BACKOFF_MS.length) throw error;
      await sleep(retryAfterMs(headers) ?? RELEASE_RETRY_BACKOFF_MS[attempt]);
    }
  }
}

/** GET a Discogs API URL, retrying a 429. */
const getWithRetry = <T>(
  url: string,
  sleep: (ms: number) => Promise<void>,
  expectedStatuses?: readonly number[],
): Promise<T> => requestWithRetry<T>(url, {}, sleep, expectedStatuses);

/**
 * One release's details. A 429 is retried up to
 * `RELEASE_RETRY_BACKOFF_MS.length` times, after Retry-After when Discogs sends
 * it and the backoff otherwise; then it throws like any other failure.
 */
export async function getReleaseDetails(
  releaseId: string,
  { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<DiscogsReleaseDetails> {
  // A release id is digits; never let anything else shape the request path.
  if (!/^\d+$/.test(releaseId)) throw new Error(`Invalid Discogs release id: ${releaseId}`);
  return getWithRetry<DiscogsReleaseDetails>(
    `https://api.discogs.com/releases/${releaseId}`,
    sleep,
  );
}

/**
 * One page of a user's wantlist (#1384), retried on a 429 like release
 * fetches. Wantlists can be private: a 403 or 404 throws, and the import then
 * leaves ownership alone rather than treating every want as removed.
 */
export async function getWantlistPage(
  username: string,
  page: number = 1,
  perPage = 100,
  { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<DiscogsWantlistPage> {
  return getWithRetry<DiscogsWantlistPage>(
    `https://api.discogs.com/users/${encodeURIComponent(username)}/wants?page=${page}&per_page=${perPage}`,
    sleep,
  );
}

/** What `PUT /users/{username}/wants/{release_id}` returns: the want as it now stands. */
export type DiscogsWantWritten = {
  id?: number;
  date_added?: string;
  rating?: number;
  notes?: string | null;
};

/**
 * Add a release to a user's wantlist (#1416). Only the account whose token the
 * server holds can be written; Discogs answers 401 for any other. Adding a
 * release that is already wanted is not an error: Discogs returns the want.
 * `notes` are sent only when given. A 429 retries like the reads; every other
 * failure (a 404 for a release that doesn't exist, a 401 without a token)
 * throws with its `status`.
 */
export async function putWant(
  username: string,
  releaseId: string,
  { notes }: { notes?: string } = {},
  { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<DiscogsWantWritten> {
  const body = notes ? JSON.stringify({ notes }) : undefined;
  const written = await requestWithRetry<DiscogsWantWritten | null>(
    `https://api.discogs.com/users/${encodeURIComponent(username)}/wants/${encodeURIComponent(releaseId)}`,
    { method: "PUT", ...(body ? { body, headers: { "Content-Type": "application/json" } } : {}) },
    sleep,
  );
  return written ?? {};
}

/**
 * Remove a release from a user's wantlist (#1416). `removed: false` for a 404:
 * it was not on the list, which is what the caller wanted. Everything else
 * that is not a success throws; a 429 retries like the reads.
 */
export async function deleteWant(
  username: string,
  releaseId: string,
  { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ removed: boolean }> {
  try {
    await requestWithRetry<unknown>(
      `https://api.discogs.com/users/${encodeURIComponent(username)}/wants/${encodeURIComponent(releaseId)}`,
      { method: "DELETE" },
      sleep,
    );
    return { removed: true };
  } catch (error) {
    if ((error as { status?: number }).status === 404) return { removed: false };
    throw error;
  }
}

/** Whether the server has a Discogs token: master years are only fetched with one. */
export function hasDiscogsToken(): boolean {
  return Boolean(process.env.DISCOGS_USER_TOKEN);
}

/**
 * A master release's year (#1331), the one fact "About this record" needs that
 * the saved release file lacks. `found: false` for a 404 (a deleted master);
 * a year of 0 (Discogs' "unknown") is null. 429s retry as for releases.
 */
export async function getMasterYear(
  masterId: number,
  { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ found: true; year: number | null } | { found: false }> {
  try {
    const master = await getWithRetry<{ year?: unknown }>(
      `https://api.discogs.com/masters/${encodeURIComponent(String(masterId))}`,
      sleep,
    );
    const year = Number(master?.year);
    return { found: true, year: Number.isInteger(year) && year > 0 ? year : null };
  } catch (error) {
    if ((error as { status?: number }).status === 404) return { found: false };
    throw error;
  }
}

/** An amount as the marketplace returns it. */
export type DiscogsMarketPrice = { value: number; currency: string };

/** `GET /marketplace/stats/{id}`: how many copies are for sale and the lowest asking price. */
export type DiscogsMarketStats = {
  numForSale: number;
  /** Null when nothing is for sale. It ignores condition and shipping. */
  lowestPrice: DiscogsMarketPrice | null;
};

/** One entry of `GET /masters/{id}/versions`; every field but `id` can be missing. */
export type DiscogsMasterVersion = {
  id: number;
  title?: string;
  format?: string;
  major_formats?: string[];
  label?: string;
  country?: string;
  /** A year, as Discogs spells it ("1989"), or a full date. */
  released?: string;
};

export type DiscogsMasterVersionsPage = {
  versions: DiscogsMasterVersion[];
  pagination?: { page: number; pages: number; items?: number };
};

/** Price suggestions by condition name ("Very Good Plus (VG+)"). */
export type DiscogsPriceSuggestions = Record<string, DiscogsMarketPrice>;

const asPrice = (raw: unknown): DiscogsMarketPrice | null => {
  const { value, currency } = (raw ?? {}) as { value?: unknown; currency?: unknown };
  const amount = Number(value);
  if (value == null || !Number.isFinite(amount) || amount < 0) return null;
  return { value: amount, currency: typeof currency === "string" ? currency : "" };
};

/**
 * A release's marketplace stats (#1396). The marketplace needs the token: a 401
 * (or any other failure) throws. A 404 is a release that is gone, so `null`.
 * 429s retry like release fetches.
 */
export async function getMarketplaceStats(
  releaseId: string,
  { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<DiscogsMarketStats | null> {
  try {
    const stats = await getWithRetry<{ num_for_sale?: unknown; lowest_price?: unknown }>(
      `https://api.discogs.com/marketplace/stats/${encodeURIComponent(releaseId)}`,
      sleep,
      [404],
    );
    const count = Number(stats?.num_for_sale);
    return {
      numForSale: Number.isInteger(count) && count > 0 ? count : 0,
      lowestPrice: asPrice(stats?.lowest_price),
    };
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

/**
 * Suggested prices by condition. They exist only when the token's account has
 * seller settings, so any failure but a rate limit is "no suggestion", not an
 * error. A 429 that outlasts the retries still throws: the caller stops the run.
 */
export async function getPriceSuggestions(
  releaseId: string,
  { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<DiscogsPriceSuggestions | null> {
  try {
    const raw = await getWithRetry<Record<string, unknown>>(
      `https://api.discogs.com/marketplace/price_suggestions/${encodeURIComponent(releaseId)}`,
      sleep,
      [404],
    );
    const suggestions: DiscogsPriceSuggestions = {};
    for (const [condition, price] of Object.entries(raw ?? {})) {
      const parsed = asPrice(price);
      if (parsed) suggestions[condition] = parsed;
    }
    return Object.keys(suggestions).length > 0 ? suggestions : null;
  } catch (error) {
    if ((error as { status?: number }).status === 429) throw error;
    return null;
  }
}

/**
 * A master's vinyl pressings, newest first, one page (#1396): the 100 most
 * recent are plenty for "the wanted release plus the 10 most recent". `null`
 * for a master that no longer exists.
 */
export async function getMasterVersions(
  masterId: string | number,
  { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<DiscogsMasterVersion[] | null> {
  try {
    const page = await getWithRetry<DiscogsMasterVersionsPage>(
      `https://api.discogs.com/masters/${encodeURIComponent(String(masterId))}/versions?format=Vinyl&sort=released&sort_order=desc&per_page=100`,
      sleep,
    );
    return Array.isArray(page?.versions) ? page.versions : [];
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

export type DiscogsUserLookup = { found: true; releaseCount: number } | { found: false };

/**
 * Whether a Discogs user exists and how many releases their whole collection
 * ("All" folder) holds. One request, made only when someone asks. A 404 is an
 * unknown user and a 403 a private collection: both are "not found", because
 * neither can be synced. Any other failure throws.
 */
export async function lookupDiscogsUser(username: string): Promise<DiscogsUserLookup> {
  const url = `https://api.discogs.com/users/${encodeURIComponent(username)}/collection/folders/0`;
  try {
    const folder = await discogsHttp<{ count?: number }>(url, {
      headers: { Authorization: `Discogs token=${DISCOGS_USER_TOKEN}` },
    });
    return { found: true, releaseCount: folder.count ?? 0 };
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404 || status === 403) return { found: false };
    throw error;
  }
}

/** Artist payload, including the fields the open-source matching follow-up needs. */
export async function getArtistDetails(id: string): Promise<DiscogsArtistPayload | null> {
  try {
    return await getWithRetry<DiscogsArtistPayload>(
      `https://api.discogs.com/artists/${encodeURIComponent(id)}`,
      wait,
    );
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Exploration reads (#1418). Raw payloads: `src/lib/discogs/explore.ts` parses
// them. All of them go through one process-wide pace, so an artist's five
// pages, a label and a search started at once still reach Discogs one at a
// time (60 a minute with a token).

/** The gap between two exploration requests. */
export const EXPLORE_PACE_MS = 1_100;

export type DiscogsReadDeps = {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

let lastExploreRequestAt = 0;
let explorePace: Promise<void> = Promise.resolve();

/** Wait out the pace gap (queued behind any request already waiting), then run `fn`. */
async function pacedRequest<T>(deps: DiscogsReadDeps, fn: () => Promise<T>): Promise<T> {
  const sleep = deps.sleep ?? wait;
  const now = deps.now ?? Date.now;
  const turn = explorePace.then(async () => {
    const gap = lastExploreRequestAt + EXPLORE_PACE_MS - now();
    if (gap > 0) await sleep(gap);
    lastExploreRequestAt = now();
  });
  explorePace = turn.catch(() => {});
  await turn;
  return fn();
}

/** Forget the exploration pace; for tests. */
export function resetExplorePacing(): void {
  lastExploreRequestAt = 0;
  explorePace = Promise.resolve();
}

const exploreGet = <T>(url: string, deps: DiscogsReadDeps): Promise<T> =>
  pacedRequest(deps, () => getWithRetry<T>(url, deps.sleep ?? wait));

/** A 404 as null; every other failure throws with its `status`. */
async function exploreGetOrNull<T>(url: string, deps: DiscogsReadDeps): Promise<T | null> {
  try {
    return await exploreGet<T>(url, deps);
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

const idPath = (id: number) => {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`Invalid Discogs id: ${id}`);
  return String(id);
};

/** One page of an artist's releases and masters, oldest first. Null for an unknown artist. */
export function getArtistReleasesPage(
  artistId: number,
  page: number,
  perPage: number,
  deps: DiscogsReadDeps = {},
): Promise<unknown | null> {
  return exploreGetOrNull(
    `https://api.discogs.com/artists/${idPath(artistId)}/releases?sort=year&sort_order=asc&per_page=${perPage}&page=${page}`,
    deps,
  );
}

/** One page of a label's catalogue. Null for an unknown label. */
export function getLabelReleasesPage(
  labelId: number,
  page: number,
  perPage: number,
  deps: DiscogsReadDeps = {},
): Promise<unknown | null> {
  return exploreGetOrNull(
    `https://api.discogs.com/labels/${idPath(labelId)}/releases?per_page=${perPage}&page=${page}`,
    deps,
  );
}

/** `GET /labels/{id}`: its name and URLs. Null for an unknown label. */
export function getLabelProfile(labelId: number, deps: DiscogsReadDeps = {}) {
  return exploreGetOrNull<unknown>(`https://api.discogs.com/labels/${idPath(labelId)}`, deps);
}

/** `GET /artists/{id}`, paced with the other exploration reads. Null for an unknown artist. */
export function getArtistProfilePayload(artistId: number, deps: DiscogsReadDeps = {}) {
  return exploreGetOrNull<unknown>(`https://api.discogs.com/artists/${idPath(artistId)}`, deps);
}

/** `GET /masters/{id}`, the whole payload. Null for a deleted master. */
export function getMasterPayload(masterId: number, deps: DiscogsReadDeps = {}) {
  return exploreGetOrNull<unknown>(`https://api.discogs.com/masters/${idPath(masterId)}`, deps);
}

/** One page of `GET /database/search` (token required: a 401 throws). */
export function searchDatabasePage(
  params: URLSearchParams,
  deps: DiscogsReadDeps = {},
): Promise<unknown> {
  return exploreGet(`https://api.discogs.com/database/search?${params.toString()}`, deps);
}

/** A master's vinyl pressings (`getMasterVersions`), paced with the exploration reads. */
export function getMasterVersionsPaced(masterId: number, deps: DiscogsReadDeps = {}) {
  return pacedRequest(deps, () => getMasterVersions(masterId, { sleep: deps.sleep ?? wait }));
}
