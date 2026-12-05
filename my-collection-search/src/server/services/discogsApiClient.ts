import type { DiscogsReleaseDetails } from "@/types/discogs";
import { http } from "@/services/http";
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
  return await http<DiscogsCollectionPage>(url, {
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

/** GET a Discogs API URL, retrying a 429 like `getReleaseDetails` documents. */
async function getWithRetry<T>(url: string, sleep: (ms: number) => Promise<void>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await http<T>(url, {
        headers: DISCOGS_USER_TOKEN ? { Authorization: `Discogs token=${DISCOGS_USER_TOKEN}` } : {},
      });
    } catch (error) {
      const { status, headers } = error as { status?: number; headers?: Headers };
      if (status !== 429 || attempt >= RELEASE_RETRY_BACKOFF_MS.length) throw error;
      await sleep(retryAfterMs(headers) ?? RELEASE_RETRY_BACKOFF_MS[attempt]);
    }
  }
}

/**
 * One release's details. A 429 is retried up to
 * `RELEASE_RETRY_BACKOFF_MS.length` times, after Retry-After when Discogs sends
 * it and the backoff otherwise; then it throws like any other failure.
 */
export async function getReleaseDetails(
  releaseId: string,
  { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<DiscogsReleaseDetails> {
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
    const folder = await http<{ count?: number }>(url, {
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
