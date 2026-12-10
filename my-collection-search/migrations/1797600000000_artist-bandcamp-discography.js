/**
 * An artist's Bandcamp discography (#1430, epic #584): the last read of one
 * Bandcamp `/music` page, shared by every caller (the page is public; whether
 * a library may read it is the `library_settings.bandcamp_lookup` check).
 *
 * - Keyed by the Bandcamp page address, taken only from a Discogs artist's
 *   profile links, never searched for.
 * - `releases` is what the page listed (title, address, cover, year when shown),
 *   rewritten by each successful read. A failed read sets `failed_at` and
 *   `last_error` and keeps the last good list, so a lookup can still show it.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

export const up = (pgm) => {
  pgm.createTable("artist_bandcamp_discography", {
    bandcamp_url: { type: "text", primaryKey: true },
    releases: { type: "jsonb", notNull: true, default: pgm.func("'[]'::jsonb") },
    checked_at: { type: "timestamptz" },
    failed_at: { type: "timestamptz" },
    last_error: { type: "text" },
  });
};

export const down = (pgm) => {
  pgm.dropTable("artist_bandcamp_discography");
};
