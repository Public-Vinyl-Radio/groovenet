/**
 * Passed albums' audio in the orphan scan (#1719).
 *
 * `storage_orphan_scan.passed_albums` holds the third list of the scan: albums
 * taken off the wantlist (`passed`) that still hold audio, grouped per album.
 * Expand-only: the previous release neither reads nor writes the column, and its
 * scan inserts leave the default in place (#1477).
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.addColumns("storage_orphan_scan", {
    passed_albums: { type: "jsonb", notNull: true, default: "[]" },
  });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.dropColumns("storage_orphan_scan", ["passed_albums"]);
};
