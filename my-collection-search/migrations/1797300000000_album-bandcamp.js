/**
 * Bandcamp lookup for wanted albums (#1397, epic #1383).
 *
 * - `library_settings.bandcamp_lookup`: the opt-in, off unless a row says
 *   otherwise. Separate from `track_market`: it reads Bandcamp's own pages,
 *   which have no public API and can change without notice.
 * - `album_bandcamp`: the last lookup for one wanted album, rewritten each run
 *   (no history). `status` is null until a lookup finishes. `vinyl` and `digital`
 *   are what the page listed; they are kept for a `possible` match too, so
 *   confirming one shows prices without another request, but are never shown
 *   until it is `matched`. `confirmed` marks the owner's call, which refreshes
 *   keep. `refreshing_at` marks a run in progress; `failed_at`/`last_error` the
 *   last run that failed, cleared by the next success.
 * - `album_bandcamp_rejections`: URLs the owner said are not this album, kept
 *   per album so a refresh never offers one again.
 */
export const up = (pgm) => {
  pgm.addColumns("library_settings", {
    bandcamp_lookup: { type: "boolean", notNull: true, default: false },
  });

  pgm.createTable("album_bandcamp", {
    release_id: { type: "varchar(255)", notNull: true },
    friend_id: { type: "integer", notNull: true },
    status: { type: "text" },
    confirmed: { type: "boolean", notNull: true, default: false },
    url: { type: "text" },
    title: { type: "text" },
    artist: { type: "text" },
    label: { type: "text" },
    packages_known: { type: "boolean", notNull: true, default: true },
    vinyl: { type: "jsonb", notNull: true, default: pgm.func("'[]'::jsonb") },
    digital: { type: "jsonb" },
    vinyl_in_stock: { type: "boolean", notNull: true, default: false },
    checked_at: { type: "timestamptz" },
    refreshing_at: { type: "timestamptz" },
    failed_at: { type: "timestamptz" },
    last_error: { type: "text" },
  });
  pgm.addConstraint("album_bandcamp", "album_bandcamp_pkey", {
    primaryKey: ["friend_id", "release_id"],
  });
  pgm.addConstraint("album_bandcamp", "album_bandcamp_status_check", {
    check: "status IS NULL OR status IN ('matched', 'possible', 'none')",
  });
  pgm.addConstraint("album_bandcamp", "album_bandcamp_url_check", {
    check: "(status IN ('matched', 'possible')) = (url IS NOT NULL) OR status IS NULL",
  });
  pgm.addConstraint("album_bandcamp", "album_bandcamp_album_fkey", {
    foreignKeys: {
      columns: ["release_id", "friend_id"],
      references: "albums(release_id, friend_id)",
      onDelete: "CASCADE",
    },
  });
  pgm.createIndex("album_bandcamp", ["checked_at"]);
  pgm.createIndex("album_bandcamp", ["friend_id", "release_id"], {
    name: "album_bandcamp_in_stock_idx",
    where: "status = 'matched' AND vinyl_in_stock",
  });

  pgm.createTable("album_bandcamp_rejections", {
    release_id: { type: "varchar(255)", notNull: true },
    friend_id: { type: "integer", notNull: true },
    url: { type: "text", notNull: true },
    rejected_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("album_bandcamp_rejections", "album_bandcamp_rejections_pkey", {
    primaryKey: ["friend_id", "release_id", "url"],
  });
  pgm.addConstraint("album_bandcamp_rejections", "album_bandcamp_rejections_album_fkey", {
    foreignKeys: {
      columns: ["release_id", "friend_id"],
      references: "albums(release_id, friend_id)",
      onDelete: "CASCADE",
    },
  });
};

export const down = (pgm) => {
  pgm.dropTable("album_bandcamp_rejections");
  pgm.dropTable("album_bandcamp");
  pgm.dropColumns("library_settings", ["bandcamp_lookup"]);
};
