/**
 * Album ownership and the Discogs wantlist import (#1384, epic #1383).
 *
 * `albums.ownership` is `owned` (in the Discogs collection, every existing
 * row), `wanted` (on the wantlist only) or `passed` (taken off the wantlist
 * without being bought). A status, not a separate library, so buying a record
 * changes one value and its tracks, ratings, plays and playlists stay put.
 * `wanted_at` is the want's `date_added`; `passed_at` when it left the wantlist.
 *
 * `discogs_want_notes` / `discogs_want_rating` hold the want's notes and rating
 * as Discogs last sent them. The import copies them into `album_notes` /
 * `album_rating` only while those still equal that value (or are blank before
 * the first import), so an edit made in Groovenet, through any path, is never
 * overwritten.
 *
 * `library_settings` holds per-library switches, one row per library, created
 * on first write; `import_wantlist` is off unless a row says otherwise.
 *
 * `discogs_imports` reports what the wantlist did: `wants_found` (null when the
 * wantlist was not read), and how many albums became wanted, were promoted to
 * owned and were passed.
 */
export const up = (pgm) => {
  pgm.addColumns("albums", {
    ownership: { type: "varchar(8)", notNull: true, default: "owned" },
    wanted_at: { type: "timestamptz" },
    passed_at: { type: "timestamptz" },
    discogs_want_notes: { type: "text" },
    discogs_want_rating: { type: "smallint" },
  });
  pgm.addConstraint("albums", "albums_ownership_check", {
    check: "ownership IN ('owned', 'wanted', 'passed')",
  });
  // Nearly every row is owned: index only the rest, which is what the
  // ownership filter and the later phases (#1385–#1387) look up.
  pgm.createIndex("albums", ["friend_id", "ownership"], {
    name: "albums_not_owned_idx",
    where: "ownership <> 'owned'",
  });

  pgm.createTable("library_settings", {
    friend_id: {
      type: "integer",
      primaryKey: true,
      references: "friends(id)",
      onDelete: "CASCADE",
    },
    import_wantlist: { type: "boolean", notNull: true, default: false },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.addColumns("discogs_imports", {
    wants_found: { type: "integer" },
    wanted: { type: "integer", notNull: true, default: 0 },
    promoted: { type: "integer", notNull: true, default: 0 },
    passed: { type: "integer", notNull: true, default: 0 },
  });
};

export const down = (pgm) => {
  pgm.dropColumns("discogs_imports", ["wants_found", "wanted", "promoted", "passed"]);
  pgm.dropTable("library_settings");
  pgm.dropIndex("albums", ["friend_id", "ownership"], { name: "albums_not_owned_idx" });
  pgm.dropConstraint("albums", "albums_ownership_check");
  pgm.dropColumns("albums", [
    "ownership",
    "wanted_at",
    "passed_at",
    "discogs_want_notes",
    "discogs_want_rating",
  ]);
};
