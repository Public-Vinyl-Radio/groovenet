/**
 * SQL predicate: the album at `alias` is in the collection. The one rule for
 * "owned only" (counts, Chores, shelf codes, play matching in #1385).
 */
export function ownedAlbumSql(alias = "a"): string {
  return `${alias}.ownership = 'owned'`;
}

/** Legacy standalone tracks have no album status. Exclude explicitly non-owned releases. */
export function ownedTrackSql(alias: string): string {
  return `NOT EXISTS (SELECT 1 FROM albums shelf WHERE shelf.friend_id = ${alias}.friend_id
    AND shelf.release_id = ${alias}.release_id AND shelf.ownership <> 'owned')`;
}

/** Standalone tracks remain searchable when there is no album row. */
export function visibleTrackSql(alias: string): string {
  return `NOT EXISTS (SELECT 1 FROM albums hidden WHERE hidden.friend_id = ${alias}.friend_id
    AND hidden.release_id = ${alias}.release_id AND hidden.ownership = 'passed')`;
}
