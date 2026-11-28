/**
 * "About this record" facts parsed from the saved Discogs release (#1331).
 *
 * Keyed by `albums.id` (the serial added in #703), so each library's copy of a
 * release has its own rows, exactly as `album_artists` does, and deleting the
 * album deletes them. Kept out of `albums` itself: album reads select `a.*`
 * into every list and search hit, and notes run to 6 KB.
 *
 * - `album_release_facts`: one row per parsed album. `source_hash` is the
 *   parse (plus the parser version), so a backfill skips an unchanged album.
 *   `notes_segments` keeps the references the notes make (an artist, a label,
 *   another release) so the reader can link them; `notes_text` is the same
 *   notes as plain text. The owner's own `albums.album_notes` is untouched.
 * - `album_credits`: one row per credited role, release-level (`tracks` is the
 *   credit's own track list, null for the whole record) or on one track
 *   (`track_position`).
 * - `album_companies`: every company the release lists; the reader filters.
 * - `discogs_masters`: the one thing not in the release file, the master's
 *   year. Shared by every library (a master is public, global data), so each
 *   master is fetched once. `not_found` records a 404 so it is not asked again.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

const albumRef = {
  type: "integer",
  notNull: true,
  references: "albums(id)",
  onDelete: "CASCADE",
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.createTable("album_release_facts", {
    album_id: { ...albumRef, primaryKey: true },
    master_id: { type: "bigint" },
    release_year: { type: "integer" },
    reissue_format: { type: "text[]", notNull: true, default: "{}" },
    notes_text: { type: "text" },
    notes_segments: { type: "jsonb", notNull: true, default: "[]" },
    source_hash: { type: "text", notNull: true },
    parsed_at: { type: "timestamptz", notNull: true, default: pgm.func("current_timestamp") },
  });
  pgm.createIndex("album_release_facts", "master_id");

  pgm.createTable("album_credits", {
    album_id: albumRef,
    ordinal: { type: "integer", notNull: true, check: "ordinal >= 0" },
    discogs_artist_id: { type: "bigint" },
    name: { type: "text", notNull: true },
    credited_as: { type: "text", notNull: true },
    role: { type: "text", notNull: true },
    role_raw: { type: "text", notNull: true },
    role_detail: { type: "text" },
    role_class: {
      type: "text",
      notNull: true,
      check: "role_class IN ('instrument', 'vocal', 'production', 'other')",
    },
    tracks: { type: "text" },
    track_position: { type: "text" },
  });
  pgm.addConstraint("album_credits", "album_credits_pkey", {
    primaryKey: ["album_id", "ordinal"],
  });
  pgm.createIndex("album_credits", "discogs_artist_id");

  pgm.createTable("album_companies", {
    album_id: albumRef,
    ordinal: { type: "integer", notNull: true, check: "ordinal >= 0" },
    entity_type: { type: "text", notNull: true },
    name: { type: "text", notNull: true },
    discogs_id: { type: "bigint" },
    catno: { type: "text" },
  });
  pgm.addConstraint("album_companies", "album_companies_pkey", {
    primaryKey: ["album_id", "ordinal"],
  });

  pgm.createTable("discogs_masters", {
    master_id: { type: "bigint", primaryKey: true },
    year: { type: "integer" },
    status: { type: "text", notNull: true, check: "status IN ('found', 'not_found')" },
    fetched_at: { type: "timestamptz", notNull: true, default: pgm.func("current_timestamp") },
  });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.dropTable("discogs_masters");
  pgm.dropTable("album_companies");
  pgm.dropTable("album_credits");
  pgm.dropTable("album_release_facts");
};
