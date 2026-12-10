/**
 * Discogs exploration data (#1418): pure parsing of the four Discogs reads an
 * exploration needs, the album-format filter, the shared-id rules and cache
 * freshness. No I/O. Every field but an id can be missing from Discogs, so
 * each parser reads defensively and never throws on a partial row.
 *
 * Shapes, and which came from live responses, are in
 * `__tests__/fixtures/explore/README.md`.
 */

/** Community counts: how many Discogs users have the record and want it. Null when the listing omits them. */
export type ExploreCommunity = { have: number | null; want: number | null };

/** One row of an artist's discography: a master, or a release with no master. */
export type DiscographyItem = {
  kind: "master" | "release";
  /** The master id for a master, else the release id. */
  id: number;
  master_id: number | null;
  /** The release id: the main release of a master, or the release itself. */
  release_id: number | null;
  title: string;
  artist: string;
  year: number | null;
  /** Discogs format text ("Vinyl, LP, Album"); null when the listing gives none (masters). */
  format: string | null;
  label: string | null;
  thumb: string | null;
  community: ExploreCommunity;
};

/** One release in a label's catalogue. */
export type LabelReleaseItem = {
  release_id: number;
  /** Only when the listing carries it; the service fills it from the library otherwise. */
  master_id: number | null;
  title: string;
  artist: string;
  year: number | null;
  format: string | null;
  catno: string | null;
  thumb: string | null;
  community: ExploreCommunity;
};

/** One master from a database search. */
export type SearchMasterItem = {
  master_id: number;
  title: string;
  artist: string;
  year: number | null;
  styles: string[];
  genres: string[];
  country: string | null;
  format: string | null;
  label: string | null;
  thumb: string | null;
  community: ExploreCommunity;
};

export type MasterArtist = { id: number | null; name: string };
export type MasterTrack = {
  position: string;
  title: string;
  duration: string | null;
  /** "track", "heading" or "index". */
  type: string;
};

/** `GET /masters/{id}`. Masters carry no community counts; those come from listings. */
export type MasterDetail = {
  master_id: number;
  title: string;
  artist: string;
  artists: MasterArtist[];
  year: number | null;
  styles: string[];
  genres: string[];
  tracklist: MasterTrack[];
  main_release_id: number | null;
  thumb: string | null;
  num_for_sale: number | null;
  lowest_price: number | null;
};

/** An artist's or label's profile: what #1430 needs to find its Bandcamp and other pages. */
export type DiscogsEntityProfile = { id: number; name: string; urls: string[] };

export type ParsedPage<T> = {
  items: T[];
  /** Total pages Discogs reports, at least 1. */
  pages: number;
  /** Total rows Discogs reports; null when it does not say. */
  total_items: number | null;
  /** Rows dropped by the parser and why, for the log. */
  skipped: Record<string, number>;
};

type Raw = Record<string, unknown>;

const asObj = (value: unknown): Raw | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : null;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asText = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const asTextOrNull = (value: unknown): string | null => asText(value) || null;

/** A positive integer id, or null. Accepts digit strings, which some listings send. */
export function asId(value: unknown): number | null {
  const n = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
}

const asCount = (value: unknown): number | null => {
  const n = Number(value);
  return value != null && value !== "" && Number.isInteger(n) && n >= 0 ? n : null;
};

/** A year; Discogs' 0 (and "0") means unknown. Takes the year from a "1991-05-01" date. */
export function asYear(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : asText(value);
  const match = /^(\d{4})/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  return year > 0 ? year : null;
}

const textList = (value: unknown): string[] =>
  asArray(value)
    .map(asText)
    .filter((s) => s.length > 0);

/** Drop Discogs' "(2)" disambiguation suffix from a name. */
export const stripDisambiguation = (name: string): string => name.replace(/\s+\(\d+\)$/, "");

function pagination(raw: Raw | null): { pages: number; total_items: number | null } {
  const p = asObj(raw?.pagination);
  const pages = asCount(p?.pages);
  return { pages: pages && pages > 0 ? pages : 1, total_items: asCount(p?.items) };
}

/** `stats.community.in_collection/in_wantlist` on artist and label listings. */
function listingCommunity(row: Raw): ExploreCommunity {
  const community = asObj(asObj(row.stats)?.community);
  return { have: asCount(community?.in_collection), want: asCount(community?.in_wantlist) };
}

const bump = (skipped: Record<string, number>, reason: string) => {
  skipped[reason] = (skipped[reason] ?? 0) + 1;
};

/**
 * One page of `GET /artists/{id}/releases`. Keeps `role: "Main"` only (not
 * appearances, remixes or credits), every master, and every release that does
 * not belong to a master (a release with a master is the master's).
 */
export function parseArtistReleasesPage(rawPage: unknown): ParsedPage<DiscographyItem> {
  const page = asObj(rawPage);
  const skipped: Record<string, number> = {};
  const items: DiscographyItem[] = [];
  for (const raw of asArray(page?.releases)) {
    const row = asObj(raw);
    const id = asId(row?.id);
    if (!row || !id) {
      bump(skipped, "invalid");
      continue;
    }
    if (asText(row.role) !== "Main") {
      bump(skipped, "not_main");
      continue;
    }
    const type = asText(row.type);
    if (type !== "master" && type !== "release") {
      bump(skipped, "invalid");
      continue;
    }
    const masterOfRelease = type === "release" ? asId(row.master_id) : null;
    if (masterOfRelease) {
      bump(skipped, "has_master");
      continue;
    }
    items.push({
      kind: type,
      id,
      master_id: type === "master" ? id : null,
      release_id: type === "master" ? asId(row.main_release) : id,
      title: asText(row.title),
      artist: stripDisambiguation(asText(row.artist)),
      year: asYear(row.year),
      format: asTextOrNull(row.format),
      label: asTextOrNull(row.label),
      thumb: asTextOrNull(row.thumb),
      community: listingCommunity(row),
    });
  }
  return { items, ...pagination(page), skipped };
}

/** One page of `GET /labels/{id}/releases`. */
export function parseLabelReleasesPage(rawPage: unknown): ParsedPage<LabelReleaseItem> {
  const page = asObj(rawPage);
  const skipped: Record<string, number> = {};
  const items: LabelReleaseItem[] = [];
  for (const raw of asArray(page?.releases)) {
    const row = asObj(raw);
    const id = asId(row?.id);
    if (!row || !id) {
      bump(skipped, "invalid");
      continue;
    }
    const artist = stripDisambiguation(asText(row.artist));
    if (isSharedArtistName(artist)) {
      bump(skipped, "various");
      continue;
    }
    items.push({
      release_id: id,
      master_id: asId(row.master_id),
      title: asText(row.title),
      artist,
      year: asYear(row.year),
      format: asTextOrNull(row.format),
      catno: asTextOrNull(row.catno),
      thumb: asTextOrNull(row.thumb),
      community: listingCommunity(row),
    });
  }
  return { items, ...pagination(page), skipped };
}

/** "Artist - Title", as search results spell their title. */
export function splitSearchTitle(title: string): { artist: string; title: string } {
  const at = title.indexOf(" - ");
  if (at < 0) return { artist: "", title };
  return {
    artist: stripDisambiguation(title.slice(0, at).trim()),
    title: title.slice(at + 3).trim(),
  };
}

/** One page of `GET /database/search?type=master`. Various-artist masters are skipped. */
export function parseSearchPage(rawPage: unknown): ParsedPage<SearchMasterItem> {
  const page = asObj(rawPage);
  const skipped: Record<string, number> = {};
  const items: SearchMasterItem[] = [];
  for (const raw of asArray(page?.results)) {
    const row = asObj(raw);
    const masterId =
      asId(row?.master_id) ?? (asText(row?.type) === "master" ? asId(row?.id) : null);
    if (!row || !masterId) {
      bump(skipped, "invalid");
      continue;
    }
    const { artist, title } = splitSearchTitle(asText(row.title));
    if (isSharedArtistName(artist)) {
      bump(skipped, "various");
      continue;
    }
    const community = asObj(row.community);
    const formats = textList(row.format);
    items.push({
      master_id: masterId,
      title,
      artist,
      year: asYear(row.year),
      styles: textList(row.style),
      genres: textList(row.genre),
      country: asTextOrNull(row.country),
      format: formats.length > 0 ? formats.join(", ") : null,
      label: textList(row.label)[0] ?? null,
      thumb: asTextOrNull(row.thumb) ?? asTextOrNull(row.cover_image),
      community: { have: asCount(community?.have), want: asCount(community?.want) },
    });
  }
  return { items, ...pagination(page), skipped };
}

/** "A & B", from Discogs' artist credits and their join words. */
export function joinArtists(rawArtists: unknown): { artists: MasterArtist[]; display: string } {
  const artists: MasterArtist[] = [];
  let display = "";
  for (const raw of asArray(rawArtists)) {
    const a = asObj(raw);
    const name = stripDisambiguation(asText(a?.anv) || asText(a?.name));
    if (!a || !name) continue;
    artists.push({ id: asId(a.id), name: stripDisambiguation(asText(a.name)) || name });
    const join = asText(a.join);
    display += name + (join ? (join === "," ? ", " : ` ${join} `) : "");
  }
  return { artists, display: display.replace(/[\s,]+$/, "").trim() };
}

/** The image to show small: the primary one's `uri150`, else the first image's. */
function thumbOf(images: unknown): string | null {
  const list = asArray(images)
    .map(asObj)
    .filter((i): i is Raw => i !== null);
  const primary = list.find((i) => asText(i.type) === "primary") ?? list[0];
  return primary ? (asTextOrNull(primary.uri150) ?? asTextOrNull(primary.uri)) : null;
}

/** `GET /masters/{id}`. Null when the payload has no usable id. */
export function parseMaster(raw: unknown): MasterDetail | null {
  const m = asObj(raw);
  const masterId = asId(m?.id);
  if (!m || !masterId) return null;
  const { artists, display } = joinArtists(m.artists);
  const price = Number(m.lowest_price);
  return {
    master_id: masterId,
    title: asText(m.title),
    artist: display,
    artists,
    year: asYear(m.year),
    styles: textList(m.styles),
    genres: textList(m.genres),
    tracklist: asArray(m.tracklist)
      .map(asObj)
      .filter((t): t is Raw => t !== null && asText(t.title).length > 0)
      .map((t) => ({
        position: asText(t.position),
        title: asText(t.title),
        duration: asTextOrNull(t.duration),
        type: asText(t.type_) || "track",
      })),
    main_release_id: asId(m.main_release),
    thumb: thumbOf(m.images),
    num_for_sale: asCount(m.num_for_sale),
    lowest_price: m.lowest_price != null && Number.isFinite(price) && price >= 0 ? price : null,
  };
}

/** `GET /artists/{id}` or `GET /labels/{id}`: id, name, the profile's URLs. */
export function parseEntityProfile(raw: unknown): DiscogsEntityProfile | null {
  const p = asObj(raw);
  const id = asId(p?.id);
  const name = stripDisambiguation(asText(p?.name));
  if (!p || !id || !name) return null;
  const urls = textList(p.urls).filter((u) => /^https?:\/\//i.test(u));
  return { id, name, urls: [...new Set(urls)] };
}

// ---------------------------------------------------------------------------
// Shared ids: "Various", "Unknown Artist", "Not On Label" are one Discogs id
// shared by thousands of unrelated records. Exploring them means nothing.

/** Various (194), Unknown Artist (355), No Artist (118760). */
export const SHARED_ARTIST_IDS: ReadonlySet<number> = new Set([194, 355, 118760]);
/** Not On Label (750); its "(X Self-released)" variants are caught by name. */
export const SHARED_LABEL_IDS: ReadonlySet<number> = new Set([750]);

export function isSharedArtistName(name: string): boolean {
  return /^(various|various artists|unknown artist|no artist)$/i.test(name.trim());
}

export function isSharedLabelName(name: string): boolean {
  return /^not on label\b/i.test(name.trim());
}

// ---------------------------------------------------------------------------
// The format filter (owner decision 2026-12-09): studio and live albums are
// in; compilations, singles, EPs, promos and unofficial releases are out.

/** Tokens that drop a record, as Discogs spells them in format text (full and short forms). */
const EXCLUDED_FORMAT_TOKENS = new Set([
  "compilation",
  "comp",
  "single",
  "maxi-single",
  "ep",
  "promo",
  "unofficial",
  "unofficial release",
  "sampler",
  "smplr",
]);
/** Tokens that show a record is an album. */
const ALBUM_FORMAT_TOKENS = new Set(["album", "lp", "live", "mini-album"]);

/** Format text as lower-case tokens, with "2xLP" counted as "lp". */
export function formatTokens(format: string | readonly string[] | null | undefined): string[] {
  const parts = Array.isArray(format) ? format : typeof format === "string" ? [format] : [];
  return parts
    .flatMap((part) => part.split(","))
    .map((token) =>
      token
        .trim()
        .toLowerCase()
        .replace(/^\d+\s*x\s*/, ""),
    )
    .filter((token) => token.length > 0);
}

/**
 * Whether a record counts as an album for exploration. Any excluded token
 * drops it, even beside "Album" ("LP, Album, Promo"). Otherwise it needs a
 * sign that it is an album: "Album", "LP", "Live" or "Mini-Album". Unknown
 * format (null: artist listings give masters none) is kept, since most masters
 * are albums and dropping them would hide the discography; discographies
 * settle those with `discographyAlbumCheck` first.
 */
export function isAlbumFormat(format: string | readonly string[] | null | undefined): boolean {
  const tokens = formatTokens(format);
  if (tokens.length === 0) return true;
  if (tokens.some((t) => EXCLUDED_FORMAT_TOKENS.has(t))) return false;
  return tokens.some((t) => ALBUM_FORMAT_TOKENS.has(t));
}

// ---------------------------------------------------------------------------
// Singles in artist discographies (#1438). Discogs artist listings give a
// master no format, so `isAlbumFormat` keeps it. Real discographies open with
// 7" singles ("Viva Nigeria / Witchcraft"), so a master with no format is
// settled in order: an A-side / B-side title is a single; otherwise its main
// release's format, from the pressings a master fetch stored; otherwise kept.

/** "Viva Nigeria / Witchcraft": an A / B title, how Discogs names a single's master. */
export function isSidesTitle(title: string): boolean {
  return /\S\s+\/\s+\S/.test(title);
}

/** A master's cached pressings (vinyl only, as `getMasterVersions` asks). */
export type MasterPressings = {
  main_release_id: number | null;
  versions: readonly { id: number; format?: string | null }[] | null;
};

/**
 * The format that decides a master: its main release's, when that is among
 * the stored pressings. The pressings are vinyl only, so a main release on CD
 * is missing: then any album pressing makes it an album, else the first
 * pressing with a format decides. Null when nothing is stored.
 */
export function mainReleaseFormat(master: MasterPressings | null | undefined): string | null {
  const versions = master?.versions;
  if (!versions || versions.length === 0) return null;
  const main = versions.find((v) => v.id === master.main_release_id && v.format);
  if (main?.format) return main.format;
  const album = versions.find((v) => v.format && isAlbumFormat(v.format));
  return album?.format ?? versions.find((v) => v.format)?.format ?? null;
}

/** What decided whether a discography row is an album. `unknown` is kept, and worth a master fetch. */
export type AlbumEvidence = "format" | "sides_title" | "main_release" | "unknown";

/** Whether a discography row is an album, and on what evidence. */
export function discographyAlbumCheck(
  item: { kind: "master" | "release"; format: string | null; title: string },
  mainFormat?: string | null,
): { album: boolean; by: AlbumEvidence } {
  if (item.format) return { album: isAlbumFormat(item.format), by: "format" };
  if (item.kind === "master" && isSidesTitle(item.title))
    return { album: false, by: "sides_title" };
  if (mainFormat) return { album: isAlbumFormat(mainFormat), by: "main_release" };
  return { album: true, by: "unknown" };
}

// ---------------------------------------------------------------------------
// Cache freshness

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_EXPLORE_CACHE_DAYS = 30;
export const DEFAULT_EXPLORE_SEARCH_CACHE_DAYS = 7;
/** Pages per call unless the caller asks for fewer or more; 100 rows each. */
export const DEFAULT_EXPLORE_MAX_PAGES = 5;
export const MAX_EXPLORE_MAX_PAGES = 20;
export const EXPLORE_PER_PAGE = 100;

const positiveDays = (raw: string | undefined, fallback: number): number => {
  const days = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(days) && days > 0
    ? days
    : fallback;
};

/** `DISCOGS_EXPLORE_CACHE_DAYS`: days a discography, label or master is re-used. */
export const exploreCacheDays = (raw = process.env.DISCOGS_EXPLORE_CACHE_DAYS): number =>
  positiveDays(raw, DEFAULT_EXPLORE_CACHE_DAYS);

/** `DISCOGS_EXPLORE_SEARCH_CACHE_DAYS`: days a search is re-used. */
export const exploreSearchCacheDays = (
  raw = process.env.DISCOGS_EXPLORE_SEARCH_CACHE_DAYS,
): number => positiveDays(raw, DEFAULT_EXPLORE_SEARCH_CACHE_DAYS);

/** Whether a row fetched at `fetchedAt` may still be used `now`. */
export function isFresh(fetchedAt: Date | string | null | undefined, days: number, now: Date) {
  if (!fetchedAt) return false;
  const at = fetchedAt instanceof Date ? fetchedAt : new Date(fetchedAt);
  return Number.isFinite(at.getTime()) && now.getTime() - at.getTime() < days * DAY_MS;
}

/**
 * Whether a cached listing answers a call that may fetch `maxPages`: fresh,
 * and either complete or fetched at least that deep.
 */
export function cachedListingUsable(
  row: { fetched_at: Date | string | null; truncated: boolean; pages_fetched: number } | null,
  { days, now, maxPages }: { days: number; now: Date; maxPages: number },
): boolean {
  if (!row || !isFresh(row.fetched_at, days, now)) return false;
  return !row.truncated || row.pages_fetched >= maxPages;
}

/** Clamp a requested page cap into 1..MAX_EXPLORE_MAX_PAGES. */
export const clampMaxPages = (value: number | null | undefined): number =>
  value == null || !Number.isFinite(value)
    ? DEFAULT_EXPLORE_MAX_PAGES
    : Math.min(MAX_EXPLORE_MAX_PAGES, Math.max(1, Math.trunc(value)));

// ---------------------------------------------------------------------------
// Search

/** What reaches Discogs; everything else (year range, sort, filters) runs on the cached rows. */
export type DiscogsSearchQuery = {
  style: string | null;
  genre: string | null;
  /** Only a single year is sent; a range is filtered locally. */
  year: number | null;
  country: string | null;
};

const clean = (value: string | null | undefined): string | null =>
  value == null ? null : value.normalize("NFKC").replace(/\s+/g, " ").trim() || null;

/** The search Discogs sees: names trimmed, a one-year range sent as `year`. */
export function discogsSearchQuery(input: {
  style?: string | null;
  genre?: string | null;
  year_from?: number | null;
  year_to?: number | null;
  country?: string | null;
}): DiscogsSearchQuery {
  const single =
    input.year_from != null && input.year_from === input.year_to ? input.year_from : null;
  return {
    style: clean(input.style),
    genre: clean(input.genre),
    year: single,
    country: clean(input.country),
  };
}

/** The cache key: the same search however it was spelled (case and spacing). */
export function searchQueryKey(query: DiscogsSearchQuery): string {
  const parts: [string, string | number | null][] = [
    ["country", query.country?.toLowerCase() ?? null],
    ["genre", query.genre?.toLowerCase() ?? null],
    ["style", query.style?.toLowerCase() ?? null],
    ["year", query.year],
  ];
  return parts.map(([k, v]) => `${k}=${v ?? ""}`).join("&");
}

/** The Discogs query string for one page of a master search. */
export function searchParams(query: DiscogsSearchQuery, page: number): URLSearchParams {
  const params = new URLSearchParams({ type: "master" });
  if (query.style) params.set("style", query.style);
  if (query.genre) params.set("genre", query.genre);
  if (query.year != null) params.set("year", String(query.year));
  if (query.country) params.set("country", query.country);
  params.set("per_page", String(EXPLORE_PER_PAGE));
  params.set("page", String(page));
  return params;
}
