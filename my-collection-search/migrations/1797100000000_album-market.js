/**
 * Discogs marketplace prices for wanted albums (#1396, epic #1383).
 *
 * - `library_settings.track_market`: the opt-in, off unless a row says otherwise.
 * - `release_market_snapshots`: one row per Discogs release per refresh run,
 *   appended so a price trend can follow later. Pressings share a table with
 *   the wanted release itself; `year`/`label`/`country`/`format` come from the
 *   master's versions list. Retention (newest 12 per release, nothing older
 *   than 90 days, always the latest) is applied by the repository after each run.
 * - `album_market`: the evaluated summary for one wanted album, rewritten each
 *   run, so lists and price sorting do one lookup instead of re-deriving the
 *   cheapest pressing from snapshots. `refreshing_at` marks a run in progress; `failed_at`/`last_error` the last
 *   run that failed, so a failing album is retried after hours, not every tick.
 */
export const up = (pgm) => {
  pgm.addColumns("library_settings", {
    track_market: { type: "boolean", notNull: true, default: false },
  });

  pgm.createTable("release_market_snapshots", {
    id: { type: "bigserial", primaryKey: true },
    release_id: { type: "varchar(255)", notNull: true },
    master_id: { type: "bigint" },
    num_for_sale: { type: "integer", notNull: true },
    lowest_price: { type: "numeric(12,2)" },
    currency: { type: "varchar(8)" },
    suggested_prices: { type: "jsonb" },
    year: { type: "integer" },
    label: { type: "text" },
    country: { type: "text" },
    format: { type: "text" },
    fetched_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("release_market_snapshots", ["release_id", { name: "fetched_at", sort: "DESC" }]);

  pgm.createTable("album_market", {
    release_id: { type: "varchar(255)", notNull: true },
    friend_id: { type: "integer", notNull: true },
    master_id: { type: "bigint" },
    this_num_for_sale: { type: "integer" },
    this_lowest_price: { type: "numeric(12,2)" },
    this_currency: { type: "varchar(8)" },
    suggested_vg_plus: { type: "numeric(12,2)" },
    suggested_currency: { type: "varchar(8)" },
    other_release_id: { type: "varchar(255)" },
    other_year: { type: "integer" },
    other_label: { type: "text" },
    other_country: { type: "text" },
    other_format: { type: "text" },
    other_num_for_sale: { type: "integer" },
    other_lowest_price: { type: "numeric(12,2)" },
    other_currency: { type: "varchar(8)" },
    repress_available: { type: "boolean", notNull: true, default: false },
    deal: { type: "boolean", notNull: true, default: false },
    pressings_checked: { type: "integer", notNull: true, default: 0 },
    checked_at: { type: "timestamptz" },
    refreshing_at: { type: "timestamptz" },
    failed_at: { type: "timestamptz" },
    last_error: { type: "text" },
  });
  pgm.addConstraint("album_market", "album_market_pkey", {
    primaryKey: ["friend_id", "release_id"],
  });
  pgm.addConstraint("album_market", "album_market_album_fkey", {
    foreignKeys: {
      columns: ["release_id", "friend_id"],
      references: "albums(release_id, friend_id)",
      onDelete: "CASCADE",
    },
  });
  pgm.createIndex("album_market", ["checked_at"]);
};

export const down = (pgm) => {
  pgm.dropTable("album_market");
  pgm.dropTable("release_market_snapshots");
  pgm.dropColumns("library_settings", ["track_market"]);
};
