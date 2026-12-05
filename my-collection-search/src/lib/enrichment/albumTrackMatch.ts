/**
 * Matching an album's tracks to a provider's tracklist (#1390): Apple Music's
 * album, or the Discogs release's videos. Pure, so the server and the album
 * enrichment screen share it.
 */

export type MatchConfidence = "high" | "low" | "none";

export type MatchTrack = {
  /** The track's place on the album, from 0. */
  index: number;
  title: string;
  durationSeconds?: number | null;
};

export type MatchCandidate = {
  /** The candidate's place in the provider's tracklist, from 0; null when it has none (videos). */
  index: number | null;
  title: string;
  durationSeconds?: number | null;
};

export type TrackMatch = { candidate: number | null; confidence: MatchConfidence };

/** Seconds two durations may differ by and still agree. */
export const DURATION_TOLERANCE_SECONDS = 6;

const EDITION_WORDS =
  /\b(remaster(ed)?|\d{4} remaster(ed)?|mono|stereo|single version|album version|bonus track|explicit|clean)\b/g;

/**
 * Lowercased, accent-folded words, without bracketed edition notes
 * ("(Remastered 2011)", "[Bonus Track]") or "feat." credits.
 */
export function normaliseTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(
      /[([][^)\]]*(remaster|bonus|version|edit(ion)?|mono|stereo|explicit)[^)\]]*[)\]]/g,
      " ",
    )
    .replace(/\b(feat\.?|ft\.?|featuring)\s.*$/g, " ")
    .replace(EDITION_WORDS, " ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokens(text: string): Set<string> {
  return new Set(text.split(" ").filter(Boolean));
}

/**
 * How alike two titles are, 0–1: 1 equal once normalised, 0.8 when one
 * contains the other as whole words, else the share of words they have in common.
 */
export function titleSimilarity(a: string, b: string): number {
  const na = normaliseTitle(a);
  const nb = normaliseTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (` ${na} `.includes(` ${nb} `) || ` ${nb} `.includes(` ${na} `)) return 0.8;
  const ta = tokens(na);
  const tb = tokens(nb);
  let shared = 0;
  for (const token of ta) if (tb.has(token)) shared += 1;
  return shared / new Set([...ta, ...tb]).size;
}

function durationsAgree(a?: number | null, b?: number | null): boolean {
  return (
    typeof a === "number" &&
    typeof b === "number" &&
    a > 0 &&
    b > 0 &&
    Math.abs(a - b) <= DURATION_TOLERANCE_SECONDS
  );
}

/** Below this a title is not a match at all. */
const MIN_TITLE_SIMILARITY = 0.5;

/**
 * Pairs each track with at most one candidate, best pairs first. A pair is
 * `high` when the titles match (equal, or one contains the other) and the
 * position or the duration agrees, or the titles are equal and there is
 * nothing to contradict them; anything else above the floor is `low`, for
 * the owner to check.
 */
export function matchTracks(tracks: MatchTrack[], candidates: MatchCandidate[]): TrackMatch[] {
  type Pair = { track: number; candidate: number; score: number; confidence: MatchConfidence };
  const pairs: Pair[] = [];
  tracks.forEach((track, t) => {
    candidates.forEach((candidate, c) => {
      const title = titleSimilarity(track.title, candidate.title);
      if (title < MIN_TITLE_SIMILARITY) return;
      const samePosition = candidate.index !== null && candidate.index === track.index;
      const sameLength = durationsAgree(track.durationSeconds, candidate.durationSeconds);
      const lengthKnown =
        typeof track.durationSeconds === "number" &&
        track.durationSeconds > 0 &&
        typeof candidate.durationSeconds === "number" &&
        candidate.durationSeconds > 0;
      const confirmed = samePosition || sameLength;
      const high = title >= 0.8 && (confirmed || (title === 1 && !(lengthKnown && !sameLength)));
      pairs.push({
        track: t,
        candidate: c,
        score: title + (samePosition ? 0.3 : 0) + (sameLength ? 0.3 : 0),
        confidence: high ? "high" : "low",
      });
    });
  });
  pairs.sort((a, b) => b.score - a.score || a.track - b.track || a.candidate - b.candidate);

  const result: TrackMatch[] = tracks.map(() => ({ candidate: null, confidence: "none" }));
  const usedCandidates = new Set<number>();
  for (const pair of pairs) {
    if (result[pair.track].candidate !== null || usedCandidates.has(pair.candidate)) continue;
    result[pair.track] = { candidate: pair.candidate, confidence: pair.confidence };
    usedCandidates.add(pair.candidate);
  }
  return result;
}

/**
 * A video's title without the artist: Discogs videos are usually titled
 * "Artist - Title", sometimes with the album after another dash.
 */
export function videoTrackTitle(videoTitle: string, artist: string): string {
  const parts = videoTitle.split(/\s+[-–—]\s+/);
  if (parts.length < 2) return videoTitle;
  const normalisedArtist = normaliseTitle(artist);
  if (normalisedArtist && titleSimilarity(parts[0], artist) >= 0.5) {
    return parts.slice(1).join(" - ");
  }
  return videoTitle;
}

/** Parses "4:05" or "1:02:03" into seconds; null when it is not a duration. */
export function parseDurationText(text?: string | null): number | null {
  if (!text) return null;
  const parts = text.trim().split(":");
  if (parts.length < 2 || parts.some((part) => !/^\d+$/.test(part))) return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}
