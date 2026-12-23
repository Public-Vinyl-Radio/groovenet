import type { Candidate, PoolAlbumRow } from "../candidates";

export const NOW = new Date("2026-12-22T15:00:00Z");
export const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

let nextId = 1;

/** An album row with tracks at the given positions (default A1, A2, B1, B2). */
export function albumRow(over: Partial<PoolAlbumRow> & { positions?: (string | null)[] } = {}) {
  const id = over.album_id ?? nextId++;
  const { positions = ["A1", "A2", "B1", "B2"], ...rest } = over;
  return {
    album_id: id,
    release_id: `r${id}`,
    friend_id: 6,
    title: `Album ${id}`,
    artist: `Artist ${id}`,
    label: null,
    date_added: null,
    album_rating: null,
    avg_track_rating: null,
    tracks: positions.map((position, i) => ({ track_id: `t${id}-${i}`, position })),
    ...rest,
  } satisfies PoolAlbumRow;
}

/** A ready candidate, for engine and picker tests. */
export function candidate(over: Partial<Candidate> = {}): Candidate {
  const id = over.albumId ?? nextId++;
  return {
    albumId: id,
    releaseId: `r${id}`,
    friendId: 6,
    title: `Album ${id}`,
    artist: `Artist ${id}`,
    label: null,
    dateAdded: null,
    rating: null,
    sideLevel: true,
    sides: ["A", "B"],
    freeSides: ["A", "B"],
    recentSides: [],
    lastSpunAt: null,
    eligible: true,
    ...over,
  };
}
