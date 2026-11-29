/**
 * An album's two years (#1338): the original year, when the music first came
 * out (from the Discogs master, or set by hand), and the pressing year, which is
 * `albums.year`. Pure and client-safe; the rule deciding the original year is
 * `resolveOriginalYear` in `src/lib/discogs/releaseFacts.ts`.
 */

/**
 * A stored year as a number. `albums.year` and `tracks.year` are varchar, and
 * "0" means unknown, as does anything that is not four digits. The SQL twin is
 * `album_pressing_year(text)` (migration `1796300000000_album-original-year`).
 */
export function parseStoredYear(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!/^\d{4}$/.test(text)) return null;
  const year = Number(text);
  return year > 0 ? year : null;
}

export type AlbumYears = {
  /** The pressing year: `albums.year`, or a track's copy of it. */
  year?: string | number | null;
  /** The original year, null or absent when not known. */
  original_year?: number | null;
};

/** The year to show, sort and filter by: the original year, else the pressing year. */
export function displayYear(item: AlbumYears): number | null {
  return item.original_year ?? parseStoredYear(item.year);
}

/** The pressing year when it is known and differs from the original year, else null. */
export function differingPressingYear(item: AlbumYears): number | null {
  const pressing = parseStoredYear(item.year);
  if (!item.original_year || !pressing || pressing === item.original_year) return null;
  return pressing;
}

/**
 * "1974 · this pressing 1998" when the years differ, else the one year known
 * ("1974"), else "". For places that show no pressing line of their own: the
 * album page's About section already says "1998 reissue of the 1974 original".
 */
export function yearWithPressing(item: AlbumYears): string {
  const year = displayYear(item);
  if (!year) return "";
  const pressing = differingPressingYear(item);
  return pressing ? `${year} · this pressing ${pressing}` : String(year);
}

/** The original year field's text as a year: null when empty, undefined when not a year. */
export function parseOriginalYearInput(text: string): number | null | undefined {
  if (text.trim() === "") return null;
  return parseStoredYear(text) ?? undefined;
}
