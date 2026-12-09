/**
 * Discogs exploration data (#1418, epic #584): what Discogs says about an
 * artist, a label, a style search and a master, cached so a dig re-uses it.
 *
 * Global, not per library: it is public Discogs data. Library status is joined
 * on read, never stored here. Each row is keyed by its Discogs id (or the
 * normalised search) with `fetched_at`; the service re-uses a row for
 * `DISCOGS_EXPLORE_CACHE_DAYS` (30), search for `DISCOGS_EXPLORE_SEARCH_CACHE_DAYS` (7).
 *
 * - `discogs_artist_discography`: the artist's `role=Main` releases and masters
 *   (`items`, parsed, every format, so the format filter runs on read), and the
 *   artist's profile (name, URLs) for #1430. `items` is null until a
 *   discography is fetched: a profile alone can be cached.
 * - `discogs_label_releases`: a label's catalogue, one item per release.
 * - `discogs_search_cache`: a normalised master search → its parsed results.
 * - `discogs_masters` (#1331) gains the master's detail and community counts.
 *   Its rows used to mean "the year was fetched"; now `status = 'listed'` is a
 *   master only seen in a listing (search or discography), with counts but no
 *   year. The year backfill treats `listed` as missing, and a listing never
 *   writes `year`, so original years (#1338) only ever come from `/masters/{id}`.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

const listingColumns = (pgm) => ({
  name: { type: "text" },
  items: { type: "jsonb" },
  total_items: { type: "integer" },
  pages_fetched: { type: "integer", notNull: true, default: 0, check: "pages_fetched >= 0" },
  truncated: { type: "boolean", notNull: true, default: false },
  fetched_at: { type: "timestamptz" },
  created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
});

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.createTable("discogs_artist_discography", {
    artist_id: { type: "bigint", primaryKey: true },
    ...listingColumns(pgm),
    profile: { type: "jsonb" },
    profile_fetched_at: { type: "timestamptz" },
  });

  pgm.createTable("discogs_label_releases", {
    label_id: { type: "bigint", primaryKey: true },
    ...listingColumns(pgm),
  });

  pgm.createTable("discogs_search_cache", {
    query_key: { type: "text", primaryKey: true },
    query: { type: "jsonb", notNull: true },
    items: { type: "jsonb", notNull: true },
    total_items: { type: "integer" },
    pages_fetched: { type: "integer", notNull: true, check: "pages_fetched >= 0" },
    truncated: { type: "boolean", notNull: true, default: false },
    fetched_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("discogs_search_cache", "fetched_at");

  pgm.dropConstraint("discogs_masters", "discogs_masters_status_check");
  pgm.addConstraint("discogs_masters", "discogs_masters_status_check", {
    check: "status IN ('found', 'not_found', 'listed')",
  });
  pgm.addColumns("discogs_masters", {
    title: { type: "text" },
    artist: { type: "text" },
    artists: { type: "jsonb" },
    styles: { type: "text[]" },
    genres: { type: "text[]" },
    thumb: { type: "text" },
    main_release_id: { type: "bigint" },
    tracklist: { type: "jsonb" },
    num_for_sale: { type: "integer" },
    lowest_price: { type: "numeric(12,2)" },
    community_have: { type: "integer" },
    community_want: { type: "integer" },
    community_at: { type: "timestamptz" },
    detail_fetched_at: { type: "timestamptz" },
    versions: { type: "jsonb" },
    versions_fetched_at: { type: "timestamptz" },
  });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.dropColumns("discogs_masters", [
    "title",
    "artist",
    "artists",
    "styles",
    "genres",
    "thumb",
    "main_release_id",
    "tracklist",
    "num_for_sale",
    "lowest_price",
    "community_have",
    "community_want",
    "community_at",
    "detail_fetched_at",
    "versions",
    "versions_fetched_at",
  ]);
  pgm.sql("DELETE FROM discogs_masters WHERE status = 'listed'");
  pgm.dropConstraint("discogs_masters", "discogs_masters_status_check");
  pgm.addConstraint("discogs_masters", "discogs_masters_status_check", {
    check: "status IN ('found', 'not_found')",
  });
  pgm.dropTable("discogs_search_cache");
  pgm.dropTable("discogs_label_releases");
  pgm.dropTable("discogs_artist_discography");
};
