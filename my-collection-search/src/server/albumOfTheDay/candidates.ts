import { normalizeAlbumTrackSides, parseTrackPosition } from "@/lib/albumTrackPosition";

/**
 * The candidate pool for album of the day (#1627): owned vinyl LPs, each with
 * its sides and spin history, and the side-level cooldown applied.
 *
 * Sides come from the Discogs tracklist positions through
 * `normalizeAlbumTrackSides`, the same grouping spin logging uses for
 * `side_key`. An album is side-level only when every track with a position
 * has a side letter (A1, B3, AA1); a track with no position at all (a Discogs
 * heading or index row) is left out. Otherwise it falls back to album-level
 * cooldown, picked whole.
 */

export type SpinMedium = "vinyl" | "digital";

export type PoolAlbumRow = {
  album_id: number;
  release_id: string;
  friend_id: number;
  title: string;
  artist: string;
  label: string | null;
  date_added: Date | null;
  /** The album's own rating, 1–5, or null. */
  album_rating: number | null;
  /** The profile's average track rating on this album, or null. */
  avg_track_rating: number | null;
  tracks: Array<{ track_id: string; position: string | null }>;
};

export type LastPlayedRow = { release_id: string; medium: SpinMedium; last_played_at: Date };

export type RecentSpinEventRow = {
  release_id: string;
  track_id: string;
  side_key: string | null;
  played_at: Date;
  medium: SpinMedium;
};

export type Candidate = {
  albumId: number;
  releaseId: string;
  friendId: number;
  title: string;
  artist: string;
  label: string | null;
  dateAdded: Date | null;
  /** 1–5 from the album rating, else the track average; null when unrated. */
  rating: number | null;
  sideLevel: boolean;
  /** Every side, in tracklist order (side-level albums only). */
  sides: string[];
  /** Sides off cooldown; for an album-level album, empty. */
  freeSides: string[];
  /** Sides spun within the cooldown, with their latest spin. */
  recentSides: Array<{ key: string; at: Date }>;
  /** The latest vinyl spin ever. */
  lastSpunAt: Date | null;
  /** Whether it may be picked today. */
  eligible: boolean;
};

const SIDE_CLASSES = new Set(["side-number", "multi-letter-side"]);
/** Sub-tracks and lone sides that still name a side: B1.a, B5.1, A. */
const SUB_TRACK = /^[A-Z]{1,2}(\d+([.\-]?[A-Z0-9]+)?)?$/;

function hasSide(position: string | null) {
  const parsed = parseTrackPosition(position);
  if (SIDE_CLASSES.has(parsed.classification)) return true;
  return parsed.classification === "freeform" && SUB_TRACK.test(parsed.normalized);
}

const positioned = (tracks: PoolAlbumRow["tracks"]) =>
  tracks.filter((t) => (t.position ?? "").trim() !== "");

/** Whether every positioned track has a side letter, so the album can be tracked by side. */
export function hasUsablePositions(tracks: PoolAlbumRow["tracks"]): boolean {
  const withPositions = positioned(tracks);
  return withPositions.length > 0 && withPositions.every((t) => hasSide(t.position));
}

export const normalizeArtist = (artist: string) => artist.trim().toLowerCase();

export function buildCandidates(
  albums: PoolAlbumRow[],
  lastPlayed: LastPlayedRow[],
  recentEvents: RecentSpinEventRow[],
  { now, cooldownDays }: { now: Date; cooldownDays: number },
): Candidate[] {
  const cutoff = now.getTime() - cooldownDays * 86_400_000;
  const last = new Map<string, Date>();
  for (const row of lastPlayed) {
    if (row.medium !== "vinyl") continue;
    const at = new Date(row.last_played_at);
    const seen = last.get(row.release_id);
    if (!seen || at > seen) last.set(row.release_id, at);
  }
  const events = new Map<string, RecentSpinEventRow[]>();
  for (const event of recentEvents) {
    if (event.medium !== "vinyl" || new Date(event.played_at).getTime() < cutoff) continue;
    const list = events.get(event.release_id) ?? [];
    list.push(event);
    events.set(event.release_id, list);
  }

  return albums.map((album) => {
    const rating = album.album_rating || album.avg_track_rating || null;
    const lastSpunAt = last.get(album.release_id) ?? null;
    const sideLevel = hasUsablePositions(album.tracks);
    const base = {
      albumId: album.album_id,
      releaseId: album.release_id,
      friendId: album.friend_id,
      title: album.title,
      artist: album.artist,
      label: album.label,
      dateAdded: album.date_added ? new Date(album.date_added) : null,
      rating,
      lastSpunAt,
      sideLevel,
    };
    if (!sideLevel) {
      const cooling = lastSpunAt != null && lastSpunAt.getTime() >= cutoff;
      return { ...base, sides: [], freeSides: [], recentSides: [], eligible: !cooling };
    }
    const groups = normalizeAlbumTrackSides(positioned(album.tracks));
    // Side letters in order (A, B … then AA), whatever order the tracklist sorts them in.
    const sides = groups
      .map((g) => g.side_key)
      .sort((a, b) => a.length - b.length || a.localeCompare(b));
    const sideOfTrack = new Map<string, string>();
    for (const group of groups)
      for (const t of group.tracks) sideOfTrack.set(t.track_id, group.side_key);
    const spun = new Map<string, Date>();
    for (const event of events.get(album.release_id) ?? []) {
      // The track's side today, else the side recorded with the spin.
      const key = sideOfTrack.get(event.track_id) ?? event.side_key?.trim().toUpperCase();
      if (!key || !sides.includes(key)) continue;
      const at = new Date(event.played_at);
      const seen = spun.get(key);
      if (!seen || at > seen) spun.set(key, at);
    }
    const freeSides = sides.filter((s) => !spun.has(s));
    const recentSides = sides
      .filter((s) => spun.has(s))
      .map((key) => ({ key, at: spun.get(key)! }));
    return { ...base, sides, freeSides, recentSides, eligible: freeSides.length > 0 };
  });
}

/** "C–D", "A, C", "A–B, D"; a run of consecutive single letters is joined with an en dash. */
export function formatSides(sides: string[]): string {
  const runs: string[][] = [];
  for (const side of sides) {
    const run = runs[runs.length - 1];
    const prev = run?.[run.length - 1];
    if (
      run &&
      side.length === 1 &&
      prev?.length === 1 &&
      side.charCodeAt(0) === prev.charCodeAt(0) + 1
    ) {
      run.push(side);
    } else runs.push([side]);
  }
  return runs.map((r) => (r.length > 1 ? `${r[0]}–${r[r.length - 1]}` : r[0])).join(", ");
}

/** "sides C–D of Hex", "side C of Hex", or "Hex" for the whole record. */
export function pickHeadline(title: string, sides: string[]) {
  if (!sides.length) return title;
  return `${sides.length === 1 ? "side" : "sides"} ${formatSides(sides)} of ${title}`;
}
