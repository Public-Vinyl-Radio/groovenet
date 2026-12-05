/**
 * Album ownership (#1384, epic #1383): `owned` (in the Discogs collection),
 * `wanted` (on the wantlist only) or `passed` (taken off the wantlist without
 * being bought). Pure, so the server's SQL and the client's filter share it.
 */
import { ALBUM_OWNERSHIPS, type AlbumOwnership } from "@groovenet/contracts";

export { ALBUM_OWNERSHIPS, type AlbumOwnership };

/** What album lists show when nothing is chosen: passed albums are hidden. */
export const DEFAULT_OWNERSHIP_FILTER: readonly AlbumOwnership[] = ["owned", "wanted"];

export const OWNERSHIP_LABELS: Record<AlbumOwnership, string> = {
  owned: "Owned",
  wanted: "Wanted",
  passed: "Passed",
};

export function isAlbumOwnership(value: unknown): value is AlbumOwnership {
  return typeof value === "string" && (ALBUM_OWNERSHIPS as readonly string[]).includes(value);
}

/**
 * Parse an `ownership` query value: comma-separated and/or repeated
 * (`owned,wanted` or `ownership=owned&ownership=wanted`). Nothing given is
 * `null` (the caller's default); an unknown value is returned in `invalid`.
 * The result is deduplicated and in `ALBUM_OWNERSHIPS` order.
 */
export function parseOwnershipFilter(values: readonly string[]): {
  ownership: AlbumOwnership[] | null;
  invalid: string[];
} {
  const parts = values
    .flatMap((v) => v.split(","))
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return { ownership: null, invalid: [] };
  const invalid = parts.filter((p) => !isAlbumOwnership(p));
  const chosen = new Set(parts.filter(isAlbumOwnership));
  return { ownership: ALBUM_OWNERSHIPS.filter((o) => chosen.has(o)), invalid };
}

/** True when `values` is exactly the default set, so a URL or chip can leave it out. */
export function isDefaultOwnershipFilter(values: readonly AlbumOwnership[]): boolean {
  return (
    values.length === DEFAULT_OWNERSHIP_FILTER.length &&
    DEFAULT_OWNERSHIP_FILTER.every((o) => values.includes(o))
  );
}

/**
 * Turn one ownership on or off in a filter, never leaving it empty (an empty
 * filter would list nothing). The result is in `ALBUM_OWNERSHIPS` order.
 */
export function toggleOwnership(
  current: readonly AlbumOwnership[],
  value: AlbumOwnership,
): AlbumOwnership[] {
  const next = current.includes(value) ? current.filter((o) => o !== value) : [...current, value];
  if (next.length === 0) return [...current];
  return ALBUM_OWNERSHIPS.filter((o) => next.includes(o));
}

/** A filter chip's words: "Wanted", "Owned + passed", "All ownership". */
export function ownershipChipLabel(values: readonly AlbumOwnership[]): string {
  if (values.length === ALBUM_OWNERSHIPS.length) return "All ownership";
  const labels = ALBUM_OWNERSHIPS.filter((o) => values.includes(o)).map((o) => OWNERSHIP_LABELS[o]);
  return labels.map((l, i) => (i === 0 ? l : l.toLowerCase())).join(" + ");
}

/**
 * SQL predicate: the album at `alias` is in the collection. The one rule for
 * "owned only" (counts, Chores, shelf codes, play matching in #1385).
 */
export function ownedAlbumSql(alias = "a"): string {
  return `${alias}.ownership = 'owned'`;
}

/**
 * SQL predicate for an ownership filter; null when every ownership is chosen
 * (no filter). The values are written as literals, not bound: only members of
 * `ALBUM_OWNERSHIPS` get through, so nothing caller-supplied reaches the SQL.
 */
export function ownershipFilterSql(
  alias: string,
  ownership: readonly AlbumOwnership[],
): string | null {
  const chosen = ALBUM_OWNERSHIPS.filter((o) => ownership.includes(o));
  if (chosen.length === ALBUM_OWNERSHIPS.length) return null;
  if (chosen.length === 0) return "false";
  if (chosen.length === 1 && chosen[0] === "owned") return ownedAlbumSql(alias);
  return `${alias}.ownership IN (${chosen.map((o) => `'${o}'`).join(", ")})`;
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
