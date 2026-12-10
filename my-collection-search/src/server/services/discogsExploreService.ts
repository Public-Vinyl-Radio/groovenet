/**
 * Discogs exploration data (#1418, epic #584): an artist's discography, a
 * label's catalogue, a master search and a master's detail, each result marked
 * owned / wanted / passed against one library.
 *
 * These functions are the API: the routes are thin wrappers, and the Explore
 * tab (#1438) and the Bandcamp tool (#1430) call them directly.
 *
 * - **Only an explicit call fetches** (a tool call, a CLI command, opening
 *   Explore): nothing here runs on a schedule or a page view.
 * - **Every Discogs request** goes through `discogsApiClient` (one pace for all
 *   exploration reads, 429 retries). A page cap (`max_pages`, default 5 × 100
 *   rows) bounds each call and reports `truncated` instead of fetching on.
 * - **Cached globally** (`discogsExploreRepository`): 30 days by default
 *   (`DISCOGS_EXPLORE_CACHE_DAYS`), searches 7 (`DISCOGS_EXPLORE_SEARCH_CACHE_DAYS`);
 *   `refresh` asks Discogs again.
 * - **Library status** is per library (default: the owner's, `DISCOGS_USERNAME`):
 *   by Discogs master first, then by release (`libraryStatusFor`).
 * - **Dismissed** (#1437): a result whose latest exploration-log action for
 *   the owner profile is unwanted, passed or not interested carries
 *   `dismissed: true` (`explorationDismissedLookup`). `setDismissedLookup`
 *   swaps the lookup (tests); null restores the log.
 */
import type {
  AlbumOwnership,
  DiscogsArtistLibraryCounts,
  DiscogsCommunity,
  DiscogsDiscographyResponse,
  DiscogsExploreFormats,
  DiscogsExploreSource,
  DiscogsLabelItem,
  DiscogsLabelResponse,
  DiscogsLibraryStatus,
  DiscogsMasterResponse,
  DiscogsSearchItem,
  DiscogsSearchResponse,
  DiscogsSearchSort,
} from "@groovenet/contracts";
import { slugifyArtistName } from "@/lib/artists/slug.js";
import {
  EXPLORE_PER_PAGE,
  SHARED_ARTIST_IDS,
  SHARED_LABEL_IDS,
  cachedListingUsable,
  clampMaxPages,
  discographyAlbumCheck,
  discogsSearchQuery,
  exploreCacheDays,
  exploreSearchCacheDays,
  isAlbumFormat,
  isFresh,
  isSharedLabelName,
  mainReleaseFormat,
  parseArtistReleasesPage,
  parseEntityProfile,
  parseLabelReleasesPage,
  parseMaster,
  parseSearchPage,
  searchParams,
  searchQueryKey,
  type DiscogsEntityProfile,
  type ParsedPage,
} from "@/lib/discogs/explore";
import {
  discogsNamesForGenre,
  discogsVocabulary,
  type DiscogsNamesForGenre,
} from "@/lib/genres/discogsStyles";
import { dbPool } from "@/lib/serverDb";
import { genreSeed, genreStyleSeed } from "@/server/genres/taxonomySeed";
import { albumFactsRepository } from "@/server/repositories/albumFactsRepository";
import {
  discogsExploreRepository,
  type LibraryMatchRow,
} from "@/server/repositories/discogsExploreRepository";
import { friendRepository } from "@/server/repositories/friendRepository";
import { genreRepository } from "@/server/repositories/genreRepository";
import {
  getArtistProfilePayload,
  getArtistReleasesPage,
  getLabelProfile,
  getLabelReleasesPage,
  getMasterPayload,
  getMasterVersionsPaced,
  hasDiscogsToken,
  searchDatabasePage,
  type DiscogsMasterVersion,
} from "@/server/services/discogsApiClient";
import { getReleasePath, loadAlbum } from "@/server/services/discogsManifestService";

// ---------------------------------------------------------------------------
// Errors

export type ExploreErrorCode = "no_token" | "not_found" | "shared_id" | "invalid" | "discogs";

const STATUS: Record<ExploreErrorCode, number> = {
  no_token: 409,
  not_found: 404,
  shared_id: 400,
  invalid: 400,
  discogs: 502,
};

/** A failure a caller can show: `status` is the HTTP status the routes answer with. */
export class ExploreError extends Error {
  readonly status: number;
  constructor(
    readonly code: ExploreErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ExploreError";
    this.status = STATUS[code];
  }
}

export const NO_TOKEN_MESSAGE =
  "Exploring Discogs needs a Discogs token: set DISCOGS_USER_TOKEN on the server";

// ---------------------------------------------------------------------------
// The dismissed hook (#1437)

/** Something a dig can dismiss. */
export type ExploreSubject = { kind: "master" | "release" | "artist" | "label"; id: number };

/** Returns the dismissed subjects among those asked, as `kind:id` keys. */
export type DismissedLookup = (
  subjects: ExploreSubject[],
  friendId: number | null,
) => Promise<Set<string>>;

export const subjectKey = (s: ExploreSubject) => `${s.kind}:${s.id}`;

/** A lookup that dismisses nothing. */
export const noDismissals: DismissedLookup = async () => new Set();
/** The exploration log (#1437), read lazily so this module never needs it loaded first. */
const logDismissals: DismissedLookup = async (subjects, friendId) => {
  const { explorationDismissedLookup } = await import("@/server/services/explorationService");
  return explorationDismissedLookup()(subjects, friendId);
};
let dismissedLookup: DismissedLookup = logDismissals;

/** Swap the dismissed lookup; null goes back to the exploration log. */
export function setDismissedLookup(lookup: DismissedLookup | null): void {
  dismissedLookup = lookup ?? logDismissals;
}

// ---------------------------------------------------------------------------
// Dependencies and options

export type ExploreDeps = {
  repo: typeof discogsExploreRepository;
  hasToken: () => boolean;
  now: () => Date;
  /** The library results are marked against when the caller names none. */
  ownerFriendId: () => Promise<number | null>;
  dismissed: () => DismissedLookup;
  getArtistReleasesPage: typeof getArtistReleasesPage;
  getLabelReleasesPage: typeof getLabelReleasesPage;
  getArtistProfile: typeof getArtistProfilePayload;
  getLabelProfile: typeof getLabelProfile;
  getMaster: typeof getMasterPayload;
  getMasterVersions: typeof getMasterVersionsPaced;
  searchPage: typeof searchDatabasePage;
  /** A master's year changed: recompute the original years that depend on it (#1338). */
  masterYearSaved: (masterId: number) => Promise<void>;
  /** A saved Discogs release file of one library, to read its label ids. */
  readRelease: (friendId: number, releaseId: string) => Promise<unknown | null>;
  log: (message: string) => void;
};

async function ownerFriendId(): Promise<number | null> {
  const username = process.env.DISCOGS_USERNAME?.trim();
  return username ? friendRepository.findIdByUsername(username) : null;
}

async function readRelease(friendId: number, releaseId: string): Promise<unknown | null> {
  const friend = await friendRepository.findById(friendId);
  const releasePath = friend ? getReleasePath(friend.username, releaseId) : null;
  return releasePath ? loadAlbum(releasePath) : null;
}

export const defaultExploreDeps: ExploreDeps = {
  repo: discogsExploreRepository,
  hasToken: hasDiscogsToken,
  now: () => new Date(),
  ownerFriendId,
  dismissed: () => dismissedLookup,
  getArtistReleasesPage,
  getLabelReleasesPage,
  getArtistProfile: getArtistProfilePayload,
  getLabelProfile,
  getMaster: getMasterPayload,
  getMasterVersions: getMasterVersionsPaced,
  searchPage: searchDatabasePage,
  masterYearSaved: async (masterId) => {
    await albumFactsRepository.refreshOriginalYears(dbPool, { masterIds: [masterId] });
  },
  readRelease,
  log: (message) => console.info(`[discogs-explore] ${message}`),
};

export type ExploreOptions = {
  /** The library to mark results against; undefined means the owner's, null none. */
  friendId?: number | null;
  /** False hides results the library owns. Default true. */
  includeOwned?: boolean;
  /** `albums` (default) drops compilations, singles, EPs, promos and unofficial releases. */
  formats?: DiscogsExploreFormats;
  /** Ask Discogs even when the cache is fresh. */
  refresh?: boolean;
  /** Pages of 100 to fetch at most; default 5. */
  maxPages?: number;
};

type Resolved = {
  friendId: number | null;
  includeOwned: boolean;
  formats: DiscogsExploreFormats;
  refresh: boolean;
  maxPages: number;
};

async function resolveOptions(opts: ExploreOptions, deps: ExploreDeps): Promise<Resolved> {
  return {
    friendId: opts.friendId === undefined ? await deps.ownerFriendId() : opts.friendId,
    includeOwned: opts.includeOwned ?? true,
    formats: opts.formats ?? "albums",
    refresh: opts.refresh ?? false,
    maxPages: clampMaxPages(opts.maxPages),
  };
}

function requireToken(deps: ExploreDeps): void {
  if (!deps.hasToken()) throw new ExploreError("no_token", NO_TOKEN_MESSAGE);
}

/** Run Discogs requests, turning a Discogs failure (429 after retries, 401, 5xx) into a 502. */
async function fromDiscogs<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ExploreError) throw error;
    const status = (error as { status?: number }).status;
    if (typeof status !== "number") throw error;
    const reason = status === 429 ? "rate limited" : `HTTP ${status}`;
    throw new ExploreError("discogs", `Discogs refused ${what} (${reason})`);
  }
}

/**
 * Fetch pages 1..cap of a listing; null when the first page is a 404. A row
 * seen on an earlier page (listings shift while paged) is kept once.
 */
async function fetchPages<T>(
  fetchPage: (page: number) => Promise<unknown | null>,
  parse: (raw: unknown) => ParsedPage<T>,
  key: (item: T) => string | number,
  maxPages: number,
): Promise<{
  items: T[];
  total_items: number | null;
  pages_fetched: number;
  truncated: boolean;
  skipped: Record<string, number>;
} | null> {
  const items: T[] = [];
  const seen = new Set<string | number>();
  const skipped: Record<string, number> = {};
  let pages = 1;
  let total: number | null = null;
  let fetched = 0;
  for (let page = 1; page <= Math.min(pages, maxPages); page += 1) {
    const raw = await fetchPage(page);
    if (raw === null) {
      if (page === 1) return null;
      break;
    }
    const parsed = parse(raw);
    fetched = page;
    pages = parsed.pages;
    total = parsed.total_items ?? total;
    for (const item of parsed.items) {
      if (seen.has(key(item))) continue;
      seen.add(key(item));
      items.push(item);
    }
    for (const [reason, n] of Object.entries(parsed.skipped)) {
      skipped[reason] = (skipped[reason] ?? 0) + n;
    }
  }
  return { items, total_items: total, pages_fetched: fetched, truncated: pages > fetched, skipped };
}

const describeSkipped = (skipped: Record<string, number>) =>
  Object.entries(skipped)
    .map(([reason, n]) => `${n} ${reason}`)
    .join(", ");

const iso = (at: Date | string | null | undefined, fallback: Date): string =>
  at ? new Date(at).toISOString() : fallback.toISOString();

// ---------------------------------------------------------------------------
// Library status

/** What a result can be matched on: its master, and the releases that stand for it. */
export type LibraryRef = { master_id: number | null; release_ids: number[] };

const OWNERSHIP_RANK: Record<AlbumOwnership, number> = { owned: 0, wanted: 1, passed: 2 };
const NOT_IN_LIBRARY: DiscogsLibraryStatus = { status: null, release_id: null, friend_id: null };

const better = (a: LibraryMatchRow | undefined, b: LibraryMatchRow) =>
  !a || OWNERSHIP_RANK[b.ownership] < OWNERSHIP_RANK[a.ownership] ? b : a;

/**
 * Where each ref stands in one library, in order. A master match wins (any
 * pressing of the work counts); otherwise one of its releases. When several
 * albums match, owned beats wanted beats passed. Albums whose release was
 * never parsed have no known master and only match by release.
 */
export async function libraryStatusFor(
  refs: LibraryRef[],
  friendId: number | null,
  deps: Pick<ExploreDeps, "repo"> = defaultExploreDeps,
): Promise<DiscogsLibraryStatus[]> {
  if (friendId === null || refs.length === 0) return refs.map(() => NOT_IN_LIBRARY);
  const masterIds = [...new Set(refs.flatMap((r) => (r.master_id ? [r.master_id] : [])))];
  const releaseIds = [...new Set(refs.flatMap((r) => r.release_ids))];
  const rows = await deps.repo.libraryMatches(friendId, masterIds, releaseIds);
  const byMaster = new Map<number, LibraryMatchRow>();
  const byRelease = new Map<string, LibraryMatchRow>();
  for (const row of rows) {
    if (row.master_id !== null)
      byMaster.set(row.master_id, better(byMaster.get(row.master_id), row));
    byRelease.set(row.release_id, better(byRelease.get(row.release_id), row));
  }
  return refs.map((ref) => {
    let match = ref.master_id ? byMaster.get(ref.master_id) : undefined;
    if (!match) {
      for (const id of ref.release_ids) {
        const row = byRelease.get(String(id));
        if (row) match = better(match, row);
      }
    }
    return match
      ? { status: match.ownership, release_id: match.release_id, friend_id: match.friend_id }
      : NOT_IN_LIBRARY;
  });
}

/** Albums by each Discogs artist in one library, per ownership; zeros when none. */
export async function artistLibraryCounts(
  discogsArtistIds: number[],
  friendId: number | null,
  deps: Pick<ExploreDeps, "repo"> = defaultExploreDeps,
): Promise<Map<number, DiscogsArtistLibraryCounts>> {
  const counts =
    friendId === null || discogsArtistIds.length === 0
      ? new Map<number, DiscogsArtistLibraryCounts>()
      : await deps.repo.artistLibraryCounts(friendId, discogsArtistIds);
  for (const id of discogsArtistIds) {
    if (!counts.has(id)) counts.set(id, { owned: 0, wanted: 0, passed: 0 });
  }
  return counts;
}

type Annotated = { library: DiscogsLibraryStatus; dismissed?: boolean };

/**
 * Mark items with their library status and dismissal, then apply the format
 * and owned filters. Counts what each filter hid.
 */
async function annotateAndFilter<T>(
  items: T[],
  {
    ref,
    subject,
    format,
    isAlbum,
  }: {
    ref: (item: T) => LibraryRef;
    subject: (item: T) => ExploreSubject;
    format: (item: T) => string | null;
    /** Overrides the format check (discographies settle formatless masters, #1438). */
    isAlbum?: (item: T) => boolean;
  },
  opts: Resolved,
  deps: ExploreDeps,
): Promise<{ items: (T & Annotated)[]; hidden: { formats: number; owned: number } }> {
  const hidden = { formats: 0, owned: 0 };
  const albumCheck = isAlbum ?? ((item: T) => isAlbumFormat(format(item)));
  const kept = items.filter((item) => {
    if (opts.formats === "albums" && !albumCheck(item)) {
      hidden.formats += 1;
      return false;
    }
    return true;
  });
  const statuses = await libraryStatusFor(kept.map(ref), opts.friendId, deps);
  const dismissed = await deps.dismissed()(kept.map(subject), opts.friendId);
  const annotated = kept.map((item, i) => ({
    ...item,
    library: statuses[i],
    ...(dismissed.has(subjectKey(subject(item))) ? { dismissed: true } : {}),
  }));
  const visible = annotated.filter((item) => {
    if (!opts.includeOwned && item.library.status === "owned") {
      hidden.owned += 1;
      return false;
    }
    return true;
  });
  return { items: visible, hidden };
}

// ---------------------------------------------------------------------------
// Resolving refs

const DIGITS = /^\d+$/;

/** A Discogs artist id, from digits or a library artist slug. */
export async function resolveArtistRef(
  ref: string,
  deps: Pick<ExploreDeps, "repo"> = defaultExploreDeps,
): Promise<number> {
  const trimmed = ref.trim();
  if (DIGITS.test(trimmed)) return Number(trimmed);
  const id = await deps.repo.findArtistDiscogsIdBySlug(trimmed.toLowerCase());
  if (!id) {
    throw new ExploreError(
      "not_found",
      `No library artist "${trimmed}" with a Discogs id; pass the Discogs artist id instead`,
    );
  }
  return id;
}

type DiscogsLabelRef = { id?: unknown; name?: unknown };

/**
 * A Discogs label id, from digits or a library label: its slug or name, as
 * one library's albums spell it. The id comes from a saved release file of
 * that label (the library stores label names, not ids), so no request is made.
 */
export async function resolveLabelRef(
  ref: string,
  friendId: number | null,
  deps: Pick<ExploreDeps, "repo" | "readRelease" | "ownerFriendId"> = defaultExploreDeps,
): Promise<number> {
  const trimmed = ref.trim();
  if (DIGITS.test(trimmed)) return Number(trimmed);
  const library = friendId ?? (await deps.ownerFriendId());
  const wanted = slugifyArtistName(trimmed);
  const notFound = new ExploreError(
    "not_found",
    `No library label "${trimmed}" with a known Discogs id; pass the Discogs label id instead`,
  );
  if (library === null || !wanted) throw notFound;
  const labels = await deps.repo.listLibraryLabels(library);
  const match = labels.find((l) => slugifyArtistName(l.label) === wanted);
  if (!match) throw notFound;
  for (const releaseId of match.release_ids) {
    const release = (await deps.readRelease(library, releaseId)) as {
      labels?: DiscogsLabelRef[];
    } | null;
    const label = (release?.labels ?? []).find(
      (l) => typeof l.name === "string" && slugifyArtistName(l.name) === wanted,
    );
    const id = Number(label?.id);
    if (Number.isSafeInteger(id) && id > 0) return id;
  }
  throw notFound;
}

// ---------------------------------------------------------------------------
// Artist discography

/**
 * An artist's discography (`role=Main` masters, and releases without one),
 * oldest first, marked against the library, with the artist's own album
 * counts and profile links. 404 for an unknown artist; 400 for a shared id
 * such as Various.
 */
export async function getArtistDiscography(
  artistId: number,
  options: ExploreOptions = {},
  deps: ExploreDeps = defaultExploreDeps,
): Promise<DiscogsDiscographyResponse> {
  requireToken(deps);
  if (SHARED_ARTIST_IDS.has(artistId)) {
    deps.log(`artist ${artistId} is a shared id (Various/Unknown); skipped`);
    throw new ExploreError(
      "shared_id",
      `Discogs artist ${artistId} is shared by unrelated records`,
    );
  }
  const opts = await resolveOptions(options, deps);
  const now = deps.now();
  const cached = await deps.repo.getArtist(artistId);
  const usable =
    !opts.refresh &&
    cached?.items != null &&
    cachedListingUsable(cached, { days: exploreCacheDays(), now, maxPages: opts.maxPages });

  let items = cached?.items ?? [];
  let profile = cached?.profile ?? null;
  let source: DiscogsExploreSource;
  if (usable) {
    source = {
      fetched_at: iso(cached!.fetched_at, now),
      cached: true,
      pages_fetched: cached!.pages_fetched,
      total_items: cached!.total_items,
      truncated: cached!.truncated,
    };
  } else {
    const fetched = await fromDiscogs(`artist ${artistId}`, async () => {
      const listing = await fetchPages(
        (page) => deps.getArtistReleasesPage(artistId, page, EXPLORE_PER_PAGE),
        parseArtistReleasesPage,
        (item) => `${item.kind}:${item.id}`,
        opts.maxPages,
      );
      if (!listing) return null;
      const profileFresh = isFresh(cached?.profile_fetched_at, exploreCacheDays(), now);
      const freshProfile =
        opts.refresh || !profileFresh
          ? parseEntityProfile(await deps.getArtistProfile(artistId))
          : null;
      return { listing, profile: freshProfile };
    });
    if (!fetched) throw new ExploreError("not_found", `Discogs has no artist ${artistId}`);
    const { listing } = fetched;
    if (Object.keys(listing.skipped).length > 0) {
      deps.log(`artist ${artistId}: left out ${describeSkipped(listing.skipped)}`);
    }
    profile = fetched.profile ?? profile;
    items = listing.items;
    await deps.repo.saveArtistDiscography(
      artistId,
      {
        name: profile?.name ?? null,
        items,
        total_items: listing.total_items,
        pages_fetched: listing.pages_fetched,
        truncated: listing.truncated,
      },
      fetched.profile,
    );
    await deps.repo.upsertListedMasters(
      items
        .filter((i) => i.kind === "master")
        .map((i) => ({
          master_id: i.id,
          title: i.title,
          artist: i.artist,
          styles: null,
          genres: null,
          thumb: i.thumb,
          community: i.community,
        })),
    );
    source = {
      fetched_at: now.toISOString(),
      cached: false,
      pages_fetched: listing.pages_fetched,
      total_items: listing.total_items,
      truncated: listing.truncated,
    };
  }

  const pressings = await deps.repo.masterPressings(
    items.filter((i) => i.kind === "master" && !i.format).map((i) => i.id),
  );
  const { items: visible, hidden } = await annotateAndFilter(
    items,
    {
      ref: (i) => ({ master_id: i.master_id, release_ids: i.release_id ? [i.release_id] : [] }),
      subject: (i) => ({ kind: i.kind, id: i.id }),
      format: (i) => i.format,
      // A formatless master: an A / B title is a single, else its main release decides (#1438).
      isAlbum: (i) =>
        discographyAlbumCheck(
          i,
          i.kind === "master" ? mainReleaseFormat(pressings.get(i.id)) : null,
        ).album,
    },
    opts,
    deps,
  );
  const counts = await artistLibraryCounts([artistId], opts.friendId, deps);
  return {
    artist: {
      id: artistId,
      name: profile?.name ?? cached?.name ?? items[0]?.artist ?? null,
      urls: profile?.urls ?? [],
      library: counts.get(artistId)!,
    },
    formats: opts.formats,
    items: visible,
    hidden,
    source,
  };
}

/**
 * An artist's Discogs profile (#1430): id, name and the profile's links, for
 * an artist outside the library. Cached with the discography; one request
 * when it is not.
 */
export async function getArtistProfile(
  artistId: number,
  { refresh = false }: { refresh?: boolean } = {},
  deps: ExploreDeps = defaultExploreDeps,
): Promise<DiscogsEntityProfile | null> {
  requireToken(deps);
  const cached = await deps.repo.getArtist(artistId);
  if (
    !refresh &&
    cached?.profile &&
    isFresh(cached.profile_fetched_at, exploreCacheDays(), deps.now())
  ) {
    return cached.profile;
  }
  const profile = parseEntityProfile(
    await fromDiscogs(`artist ${artistId}`, () => deps.getArtistProfile(artistId)),
  );
  if (profile) await deps.repo.saveArtistProfile(profile);
  return profile;
}

// ---------------------------------------------------------------------------
// Label catalogue

type LabelGroup = Omit<DiscogsLabelItem, "library" | "dismissed">;

const sumCounts = (counts: DiscogsCommunity[]): DiscogsCommunity => {
  const sum = (key: "have" | "want") => {
    const known = counts.map((c) => c[key]).filter((n): n is number => n !== null);
    return known.length > 0 ? known.reduce((a, b) => a + b, 0) : null;
  };
  return { have: sum("have"), want: sum("want") };
};

/**
 * Group a label's releases into masters where the master is known (from the
 * listing, or from any library's parsed release), in catalogue order. A
 * release with no known master stands alone.
 */
export function groupLabelReleases(
  releases: {
    release_id: number;
    master_id: number | null;
    title: string;
    artist: string;
    year: number | null;
    format: string | null;
    catno: string | null;
    thumb: string | null;
    community: DiscogsCommunity;
  }[],
  knownMasters: Map<number, number>,
): LabelGroup[] {
  const groups = new Map<string, LabelGroup & { counts: DiscogsCommunity[] }>();
  for (const r of releases) {
    const masterId = r.master_id ?? knownMasters.get(r.release_id) ?? null;
    const key = masterId ? `m${masterId}` : `r${r.release_id}`;
    const release = {
      release_id: r.release_id,
      title: r.title,
      year: r.year,
      format: r.format,
      catno: r.catno,
    };
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        kind: masterId ? "master" : "release",
        id: masterId ?? r.release_id,
        master_id: masterId,
        title: r.title,
        artist: r.artist,
        year: r.year,
        format: r.format,
        catno: r.catno,
        thumb: r.thumb,
        community: r.community,
        releases: [release],
        counts: [r.community],
      });
      continue;
    }
    group.releases.push(release);
    group.counts.push(r.community);
    if (r.year !== null && (group.year === null || r.year < group.year)) group.year = r.year;
    group.thumb ??= r.thumb;
  }
  return [...groups.values()].map(({ counts, ...group }) => ({
    ...group,
    community: sumCounts(counts),
  }));
}

/**
 * A label's catalogue, grouped to masters where known, marked against the
 * library. 404 for an unknown label; 400 for Not On Label.
 */
export async function getLabelReleases(
  labelId: number,
  options: ExploreOptions = {},
  deps: ExploreDeps = defaultExploreDeps,
): Promise<DiscogsLabelResponse> {
  requireToken(deps);
  if (SHARED_LABEL_IDS.has(labelId)) {
    deps.log(`label ${labelId} is a shared id (Not On Label); skipped`);
    throw new ExploreError("shared_id", `Discogs label ${labelId} is shared by unrelated records`);
  }
  const opts = await resolveOptions(options, deps);
  const now = deps.now();
  const cached = await deps.repo.getLabel(labelId);
  const usable =
    !opts.refresh &&
    cached?.items != null &&
    cachedListingUsable(cached, { days: exploreCacheDays(), now, maxPages: opts.maxPages });

  let name = cached?.name ?? null;
  let releases = cached?.items ?? [];
  let source: DiscogsExploreSource;
  if (usable) {
    source = {
      fetched_at: iso(cached!.fetched_at, now),
      cached: true,
      pages_fetched: cached!.pages_fetched,
      total_items: cached!.total_items,
      truncated: cached!.truncated,
    };
  } else {
    const fetched = await fromDiscogs(`label ${labelId}`, async () => {
      const profile = parseEntityProfile(await deps.getLabelProfile(labelId));
      if (!profile) return null;
      if (isSharedLabelName(profile.name)) return { profile, listing: null };
      const listing = await fetchPages(
        (page) => deps.getLabelReleasesPage(labelId, page, EXPLORE_PER_PAGE),
        parseLabelReleasesPage,
        (item) => item.release_id,
        opts.maxPages,
      );
      return { profile, listing };
    });
    if (!fetched) throw new ExploreError("not_found", `Discogs has no label ${labelId}`);
    if (!fetched.listing) {
      deps.log(`label ${labelId} (${fetched.profile.name}) is shared; skipped`);
      throw new ExploreError(
        "shared_id",
        `"${fetched.profile.name}" is shared by unrelated records`,
      );
    }
    const { listing } = fetched;
    if (Object.keys(listing.skipped).length > 0) {
      deps.log(`label ${labelId}: left out ${describeSkipped(listing.skipped)}`);
    }
    name = fetched.profile.name;
    releases = listing.items;
    await deps.repo.saveLabel(labelId, {
      name,
      items: releases,
      total_items: listing.total_items,
      pages_fetched: listing.pages_fetched,
      truncated: listing.truncated,
    });
    source = {
      fetched_at: now.toISOString(),
      cached: false,
      pages_fetched: listing.pages_fetched,
      total_items: listing.total_items,
      truncated: listing.truncated,
    };
  }

  const knownMasters = await deps.repo.mastersForReleases(
    releases.filter((r) => r.master_id === null).map((r) => r.release_id),
  );
  const groups = groupLabelReleases(releases, knownMasters);
  const { items, hidden } = await annotateAndFilter<LabelGroup>(
    groups,
    {
      ref: (g) => ({ master_id: g.master_id, release_ids: g.releases.map((r) => r.release_id) }),
      subject: (g) => ({ kind: g.kind, id: g.id }),
      // A group is an album when any of its releases on the label is.
      format: (g) => g.releases.find((r) => isAlbumFormat(r.format))?.format ?? g.format,
    },
    opts,
    deps,
  );
  return { label: { id: labelId, name }, formats: opts.formats, items, hidden, source };
}

// ---------------------------------------------------------------------------
// Style search

export type SearchInput = {
  style?: string | null;
  genre?: string | null;
  year_from?: number | null;
  year_to?: number | null;
  country?: string | null;
  sort?: DiscogsSearchSort;
};

const compareNullsLast = (a: number | null, b: number | null, desc: boolean) => {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return desc ? b - a : a - b;
};

/** Order search rows; relevance keeps Discogs' order. Stable for ties. */
export function sortSearchItems<T extends Omit<DiscogsSearchItem, "library">>(
  items: T[],
  sort: DiscogsSearchSort,
): T[] {
  if (sort === "relevance") return items;
  return [...items].sort((a, b) => {
    switch (sort) {
      case "want":
        return compareNullsLast(a.community.want, b.community.want, true);
      case "have":
        return compareNullsLast(a.community.have, b.community.have, true);
      case "year":
        return compareNullsLast(a.year, b.year, false);
      default:
        return a.title.localeCompare(b.title);
    }
  });
}

/**
 * Discogs masters by style and/or genre (one year, or a range filtered here,
 * and a country), marked against the library. Needs a style or a genre.
 */
export async function searchDiscogsMasters(
  input: SearchInput,
  options: ExploreOptions = {},
  deps: ExploreDeps = defaultExploreDeps,
): Promise<DiscogsSearchResponse> {
  requireToken(deps);
  const query = discogsSearchQuery(input);
  if (!query.style && !query.genre) throw new ExploreError("invalid", "style or genre is required");
  const sort = input.sort ?? "relevance";
  const opts = await resolveOptions(options, deps);
  const now = deps.now();
  const key = searchQueryKey(query);
  const cached = await deps.repo.getSearch(key);
  const usable =
    !opts.refresh &&
    cachedListingUsable(cached, { days: exploreSearchCacheDays(), now, maxPages: opts.maxPages });

  let rows = cached?.items ?? [];
  let source: DiscogsExploreSource;
  if (usable) {
    source = {
      fetched_at: iso(cached!.fetched_at, now),
      cached: true,
      pages_fetched: cached!.pages_fetched,
      total_items: cached!.total_items,
      truncated: cached!.truncated,
    };
  } else {
    const listing = (await fromDiscogs("the search", () =>
      fetchPages(
        (page) => deps.searchPage(searchParams(query, page)),
        parseSearchPage,
        (item) => item.master_id,
        opts.maxPages,
      ),
    ))!;
    if (Object.keys(listing.skipped).length > 0) {
      deps.log(`search ${key}: left out ${describeSkipped(listing.skipped)}`);
    }
    rows = listing.items;
    await deps.repo.saveSearch(key, query, {
      items: rows,
      total_items: listing.total_items,
      pages_fetched: listing.pages_fetched,
      truncated: listing.truncated,
    });
    await deps.repo.upsertListedMasters(
      rows.map((r) => ({
        master_id: r.master_id,
        title: r.title,
        artist: r.artist,
        styles: r.styles,
        genres: r.genres,
        thumb: r.thumb,
        community: r.community,
      })),
    );
    source = {
      fetched_at: now.toISOString(),
      cached: false,
      pages_fetched: listing.pages_fetched,
      total_items: listing.total_items,
      truncated: listing.truncated,
    };
  }

  const yearFrom = input.year_from ?? null;
  const yearTo = input.year_to ?? null;
  const inRange = (year: number | null) =>
    (yearFrom === null || (year !== null && year >= yearFrom)) &&
    (yearTo === null || (year !== null && year <= yearTo));
  const kept = rows.filter((r) => inRange(r.year));
  const { items, hidden } = await annotateAndFilter(
    sortSearchItems(kept, sort),
    {
      ref: (r) => ({ master_id: r.master_id, release_ids: [] }),
      subject: (r) => ({ kind: "master", id: r.master_id }),
      format: (r) => r.format,
    },
    opts,
    deps,
  );
  return {
    query: {
      style: query.style,
      genre: query.genre,
      year_from: yearFrom,
      year_to: yearTo,
      country: query.country,
      sort,
    },
    formats: opts.formats,
    items,
    hidden: { ...hidden, years: rows.length - kept.length },
    source,
  };
}

// ---------------------------------------------------------------------------
// Master detail

const versionItem = (v: DiscogsMasterVersion) => ({
  release_id: v.id,
  title: v.title ?? null,
  format: v.format ?? null,
  label: v.label ?? null,
  country: v.country ?? null,
  released: v.released ?? null,
});

/**
 * A master's detail: styles, genres, tracklist, main release, year, the
 * community counts last seen in a listing, and with `includeVersions` its
 * vinyl pressings, each marked against the library. 404 for a master Discogs
 * does not have. A fetch also stores the year the original-year rule (#1338) uses.
 */
export async function getMasterDetail(
  masterId: number,
  options: Pick<ExploreOptions, "friendId" | "refresh"> & { includeVersions?: boolean } = {},
  deps: ExploreDeps = defaultExploreDeps,
): Promise<DiscogsMasterResponse> {
  requireToken(deps);
  const opts = await resolveOptions(options, deps);
  const now = deps.now();
  const days = exploreCacheDays();
  let row = await deps.repo.getMaster(masterId);
  const cached = !opts.refresh && row !== null && isFresh(row.detail_fetched_at, days, now);

  if (!cached) {
    const detail = parseMaster(
      await fromDiscogs(`master ${masterId}`, () => deps.getMaster(masterId)),
    );
    if (!detail) {
      await deps.repo.saveMasterNotFound(masterId);
      throw new ExploreError("not_found", `Discogs has no master ${masterId}`);
    }
    await deps.repo.saveMasterDetail(detail);
    await deps.masterYearSaved(masterId);
    row = await deps.repo.getMaster(masterId);
  }
  if (!row || row.status === "not_found") {
    throw new ExploreError("not_found", `Discogs has no master ${masterId}`);
  }

  let versions: DiscogsMasterVersion[] | null = null;
  if (options.includeVersions) {
    if (!opts.refresh && row.versions && isFresh(row.versions_fetched_at, days, now)) {
      versions = row.versions;
    } else {
      versions =
        (await fromDiscogs(`master ${masterId} versions`, () =>
          deps.getMasterVersions(masterId),
        )) ?? [];
      await deps.repo.saveMasterVersions(masterId, versions);
    }
  }

  const artists = row.artists ?? [];
  // The work is in the library if any pressing is, whether its master is known or not.
  const pressingIds = [
    ...(row.main_release_id ? [row.main_release_id] : []),
    ...(versions ?? []).map((v) => v.id),
  ];
  const [masterStatus, ...versionStatuses] = await libraryStatusFor(
    [
      { master_id: masterId, release_ids: pressingIds },
      ...(versions ?? []).map((v) => ({ master_id: null, release_ids: [v.id] })),
    ],
    opts.friendId,
    deps,
  );
  const artistIds = artists.flatMap((a) => (a.id ? [a.id] : []));
  const counts = await artistLibraryCounts(artistIds, opts.friendId, deps);
  const dismissed = await deps.dismissed()([{ kind: "master", id: masterId }], opts.friendId);

  return {
    master_id: masterId,
    title: row.title ?? "",
    artist: row.artist ?? "",
    artists: artists.map((a) => ({ ...a, library: a.id ? counts.get(a.id)! : null })),
    year: row.year,
    styles: row.styles ?? [],
    genres: row.genres ?? [],
    tracklist: row.tracklist ?? [],
    main_release_id: row.main_release_id,
    thumb: row.thumb,
    num_for_sale: row.num_for_sale,
    lowest_price: row.lowest_price,
    community: {
      have: row.community_have,
      want: row.community_want,
      seen_at: row.community_at ? new Date(row.community_at).toISOString() : null,
    },
    library: masterStatus,
    ...(dismissed.has(subjectKey({ kind: "master", id: masterId })) ? { dismissed: true } : {}),
    versions: versions
      ? versions.map((v, i) => ({ ...versionItem(v), library: versionStatuses[i] }))
      : null,
    source: { fetched_at: iso(row.detail_fetched_at, now), cached },
  };
}

// ---------------------------------------------------------------------------
// Genre → Discogs

const VOCABULARY = discogsVocabulary(genreSeed, genreStyleSeed);

/**
 * The Discogs genre and style names a taxonomy genre covers (by id or slug),
 * so a style search can start from a genre page. Empty lists mean the genre
 * has no Discogs counterpart, and the caller should say so rather than
 * search; null means there is no such genre. See `src/lib/genres/discogsStyles.ts`.
 */
export async function discogsStylesForGenre(
  genreIdOrSlug: string,
  deps: {
    listTaxonomyNodes: () => ReturnType<typeof genreRepository.listTaxonomyNodes>;
  } = genreRepository,
): Promise<DiscogsNamesForGenre | null> {
  const nodes = await deps.listTaxonomyNodes();
  const genre = nodes.find((n) => n.id === genreIdOrSlug || n.slug === genreIdOrSlug);
  return genre ? discogsNamesForGenre(genre.id, nodes, VOCABULARY) : null;
}
