/**
 * Does this Bandcamp page hold the album we want? (#1397.) Pure, with the
 * thresholds in one place. A search hit is only a candidate: a different album
 * with the same title, or a cover version, comes back from search just as an
 * exact match does, so the album page's tracklist is compared with the Discogs
 * one before anything is shown with a price.
 *
 * - `matched`: title and artist agree, the page has (almost) every Discogs track
 *   and at most a few extras, such as bonus tracks on a deluxe pressing.
 * - `possible`: plausible but not certain (a larger edition, a differently
 *   written title or artist, a partial tracklist, Various Artists, or no Discogs
 *   tracklist to compare). Shown as a link to check, never with a price.
 * - `none`: a different artist, a different tracklist, or a different title.
 */
import { normaliseAlbumTitle } from "@/lib/openData/albumMatching";
import type { BandcampAlbum, BandcampSearchHit } from "./parse";

export type BandcampMatchStatus = "matched" | "possible" | "none";

/** What Discogs says about the wanted album. */
export type WantedAlbum = {
  title: string;
  artist: string;
  /** The structured credits (`album_artists`), in order; the display string alone when absent. */
  credits?: string[];
  /** Track titles in order; empty when the release has no tracklist. */
  tracks: string[];
};

export const THRESHOLDS = {
  /** A search hit is fetched only when its title is at least this close... */
  candidateTitle: 0.75,
  /** ...and its artist at least this close. */
  candidateArtist: 0.6,
  /** `matched` needs a title this close and an artist this close. */
  matchedTitle: 0.9,
  matchedArtist: 0.85,
  /** The share of Discogs tracks the page must hold for `matched`, and for anything at all. */
  matchedCoverage: 0.9,
  minimumCoverage: 0.5,
  /** At most this share of the page's tracks may be extras for `matched`. */
  matchedExtras: 0.35,
  /** Two track titles are the same song at this similarity. */
  sameTrack: 0.9,
} as const;

/** Album pages fetched per lookup, best candidate first. */
export const MAX_CANDIDATES = 3;

const fold = (value: string): string =>
  value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`´.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");

/** "Artist (2)" is Discogs telling two artists of one name apart. */
const withoutDiscogsSuffix = (name: string) => name.replace(/\s*\(\d+\)\s*$/, "");

const normaliseArtist = (name: string): string =>
  fold(withoutDiscogsSuffix(name)).replace(/^the\s+/, "");

const SEPARATORS =
  /\s*(?:,|;|\/|&|\bfeat\.?|\bfeaturing\b|\bwith\b|\bvs\.?|\bx\b|\band\b|\bmeets\b|\bpresents\b)\s*/i;

const levenshtein = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = row;
  }
  return previous[b.length];
};

const sortedWords = (value: string) => value.split(" ").sort().join(" ");

/** 0 to 1: edit distance over the longer string, also tried with the words in order. */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const ratio = (x: string, y: string) => 1 - levenshtein(x, y) / Math.max(x.length, y.length);
  return Math.max(ratio(a, b), ratio(sortedWords(a), sortedWords(b)));
}

/** "Title (Region Edition) - Subtitle" → "Title": bracketed notes and a dashed subtitle dropped. */
const bareTitle = (title: string): string =>
  normaliseAlbumTitle(
    title
      .replace(/[([][^)\]]*[)\]]/g, " ")
      .replace(/\s[-–—]\s.*$/, " ")
      .trim() || title,
  );

/**
 * How close two album titles are: as written once edition notes are folded out,
 * or with every bracketed note and dashed subtitle dropped (a regional or
 * deluxe edition keeps its title). The tracklist is what decides the rest.
 */
export const titleScore = (wanted: string, found: string): number =>
  Math.max(
    similarity(normaliseAlbumTitle(wanted), normaliseAlbumTitle(found)),
    similarity(bareTitle(wanted), bareTitle(found)),
  );

const isVarious = (artist: string) => /^various(?: artists)?$/.test(normaliseArtist(artist));

/** The best agreement between any credited name on either side, or the two whole strings. */
export function artistScore(wanted: string, found: string, credits: string[] = []): number {
  const split = (name: string) =>
    [name, ...name.split(SEPARATORS)].map(normaliseArtist).filter(Boolean);
  const foundNames = split(found);
  let best = 0;
  for (const a of [wanted, ...credits].flatMap(split))
    for (const b of foundNames) best = Math.max(best, similarity(a, b));
  return best;
}

const trackKey = (title: string): string =>
  fold(
    title
      .replace(/^\s*[A-Z]?\d{1,2}[.)]?\s+(?=\S)/, "")
      .replace(/[([][^)\]]*\bbonus\b[^)\]]*[)\]]/i, " "),
  );

export type TracklistComparison = {
  /** Discogs tracks found on the page. */
  shared: number;
  /** Page tracks with no Discogs counterpart. */
  extra: number;
  /** Shared over Discogs tracks; null when Discogs lists none. */
  coverage: number | null;
  /** Extras over the page's tracks. */
  extraShare: number;
};

/** Each Discogs track is looked for once among the page's tracks. */
export function compareTracklists(discogs: string[], page: string[]): TracklistComparison {
  const wanted = discogs.map(trackKey).filter(Boolean);
  const available = page.map(trackKey).filter(Boolean);
  const used = new Set<number>();
  let shared = 0;
  for (const title of wanted) {
    const at = available.findIndex(
      (candidate, i) => !used.has(i) && similarity(title, candidate) >= THRESHOLDS.sameTrack,
    );
    if (at >= 0) {
      used.add(at);
      shared += 1;
    }
  }
  const extra = available.length - shared;
  return {
    shared,
    extra,
    coverage: wanted.length > 0 ? shared / wanted.length : null,
    extraShare: available.length > 0 ? extra / available.length : 0,
  };
}

/** A URL as compared for rejections: host and path, no query, hash or trailing slash. */
export function canonicalUrl(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.hostname.toLowerCase()}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

const isBandcampPage = (raw: string): boolean => {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && /(^|\.)bandcamp\.com$/.test(url.hostname);
  } catch {
    return false;
  }
};

export type ScoredHit = BandcampSearchHit & { title_score: number; artist_score: number };

/**
 * The search hits worth fetching: on bandcamp.com, not rejected, close enough
 * in title and artist, best first (search order breaks a tie), at most
 * `MAX_CANDIDATES`.
 */
export function rankCandidates(
  hits: BandcampSearchHit[],
  wanted: WantedAlbum,
  rejected: ReadonlySet<string>,
): ScoredHit[] {
  const various = isVarious(wanted.artist);
  return hits
    .filter((hit) => isBandcampPage(hit.url) && !rejected.has(canonicalUrl(hit.url)))
    .map((hit) => ({
      ...hit,
      title_score: titleScore(wanted.title, hit.title),
      artist_score: artistScore(wanted.artist, hit.artist, wanted.credits),
    }))
    .filter(
      (hit) =>
        hit.title_score >= THRESHOLDS.candidateTitle &&
        (various || hit.artist_score >= THRESHOLDS.candidateArtist),
    )
    .map((hit, order) => ({ hit, order }))
    .sort(
      (a, b) =>
        b.hit.title_score * 0.6 +
          b.hit.artist_score * 0.4 -
          (a.hit.title_score * 0.6 + a.hit.artist_score * 0.4) || a.order - b.order,
    )
    .slice(0, MAX_CANDIDATES)
    .map(({ hit }) => hit);
}

export type BandcampAssessment = {
  status: BandcampMatchStatus;
  reason: string;
  title_score: number;
  artist_score: number;
  tracklist: TracklistComparison;
};

/** Compare an album page with the wanted album. */
export function assessAlbum(wanted: WantedAlbum, page: BandcampAlbum): BandcampAssessment {
  const various = isVarious(wanted.artist);
  const title = titleScore(wanted.title, page.title);
  const artist = page.artist ? artistScore(wanted.artist, page.artist, wanted.credits) : 0;
  const tracklist = compareTracklists(wanted.tracks, page.tracks);
  const result = (status: BandcampMatchStatus, reason: string): BandcampAssessment => ({
    status,
    reason,
    title_score: title,
    artist_score: artist,
    tracklist,
  });

  if (title < THRESHOLDS.candidateTitle) return result("none", "the title differs");
  if (!various && artist < THRESHOLDS.candidateArtist) return result("none", "the artist differs");
  if (tracklist.coverage !== null && tracklist.coverage < THRESHOLDS.minimumCoverage) {
    return result("none", "the tracklist differs");
  }
  if (tracklist.coverage === null) return result("possible", "no Discogs tracklist to compare");
  if (various) return result("possible", "a Various Artists release");
  if (title < THRESHOLDS.matchedTitle || artist < THRESHOLDS.matchedArtist) {
    return result("possible", "the title or artist is written differently");
  }
  if (tracklist.coverage < THRESHOLDS.matchedCoverage) {
    return result("possible", "part of the tracklist differs");
  }
  if (tracklist.extraShare > THRESHOLDS.matchedExtras) {
    return result("possible", "a larger edition with many extra tracks");
  }
  return result("matched", "title, artist and tracklist agree");
}
