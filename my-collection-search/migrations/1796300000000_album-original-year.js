/**
 * The original year of each album, from its Discogs master (#1338).
 *
 * `albums.year` stays the pressing year: what is on the record, and what the
 * album editor writes. `original_year` is when the music first came out, so a
 * 1998 reissue of a 1974 LP reads, sorts and filters as 1974.
 *
 * - `original_year`: null while there is no master, its year is unknown, or the
 *   master year is after the pressing year (bad data, so the pressing year
 *   stands). Equal to the pressing year for an original pressing.
 * - `original_year_source`: `master` (derived, recomputed whenever the master
 *   year, the facts or the pressing year change) or `manual` (set in the album
 *   editor; nothing derived ever overwrites it). Null exactly when the year is.
 * - `album_pressing_year(text)`: `albums.year` and `tracks.year` are varchar,
 *   and "0" means unknown. Immutable, so it can sit in an index.
 * - The index serves the Albums list's year sort and range filter, which order
 *   by `COALESCE(original_year, album_pressing_year(year))` within a library.
 *
 * The backfill below is a one-off copy of `resolvePressing`'s year rule
 * (`src/lib/discogs/releaseFacts.ts`), which the app uses from here on;
 * `albumOriginalYear.integration.test.ts` runs this SQL against that function.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * Fills derived original years from the stored facts and master years. A
 * master year counts when it is no later than the pressing year, or when the
 * pressing year is unknown. Manual years are left alone.
 */
export const FILL_ORIGINAL_YEAR_SQL = `
  UPDATE albums a
     SET original_year = d.year,
         original_year_source = CASE WHEN d.year IS NULL THEN NULL ELSE 'master' END
    FROM (
      SELECT a2.id,
             CASE
               WHEN m.year > 0
                AND (album_pressing_year(a2.year) IS NULL OR m.year <= album_pressing_year(a2.year))
               THEN m.year
             END AS year
        FROM albums a2
        LEFT JOIN album_release_facts f ON f.album_id = a2.id
        LEFT JOIN discogs_masters m ON m.master_id = f.master_id
       WHERE a2.original_year_source IS DISTINCT FROM 'manual'
    ) d
   WHERE a.id = d.id
     AND a.original_year IS DISTINCT FROM d.year
`;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE FUNCTION album_pressing_year(value text) RETURNS integer
      LANGUAGE sql IMMUTABLE PARALLEL SAFE
      RETURN CASE WHEN value ~ '^[0-9]{4}$' THEN NULLIF(value::integer, 0) END
  `);
  pgm.addColumns("albums", {
    original_year: { type: "integer" },
    original_year_source: { type: "text" },
  });
  pgm.addConstraint("albums", "albums_original_year_source_check", {
    // IS NOT NULL on both: a CHECK that comes out NULL passes, and IN (...) is NULL for a NULL.
    check: `(original_year IS NULL AND original_year_source IS NULL)
      OR (original_year IS NOT NULL AND original_year BETWEEN 1 AND 9999
          AND original_year_source IS NOT NULL AND original_year_source IN ('master', 'manual'))`,
  });
  pgm.sql(`
    CREATE INDEX albums_friend_effective_year_idx
      ON albums (friend_id, (COALESCE(original_year, album_pressing_year(year))))
  `);
  pgm.sql(FILL_ORIGINAL_YEAR_SQL);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql("DROP INDEX IF EXISTS albums_friend_effective_year_idx");
  pgm.dropConstraint("albums", "albums_original_year_source_check");
  pgm.dropColumns("albums", ["original_year", "original_year_source"]);
  pgm.sql("DROP FUNCTION album_pressing_year(text)");
};
