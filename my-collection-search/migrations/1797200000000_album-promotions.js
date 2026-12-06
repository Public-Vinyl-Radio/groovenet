/**
 * Promote a wanted album when another pressing is bought (#1387, epic #1383).
 *
 * One row per (library, wanted release, owned release) that share a Discogs
 * master. The import creates it `pending`; the owner either promotes it (the
 * wanted album's data moves to the owned one, see `albumPromotionRepository`)
 * or keeps both. The row is never deleted, so a decided pair is never offered
 * again, and a repeat promote returns `result` without moving anything.
 *
 * No foreign keys to `albums`: a promotion can remove the wanted album, and the
 * row must outlive it.
 */
export const up = (pgm) => {
  pgm.createTable("album_promotions", {
    id: { type: "serial", primaryKey: true },
    friend_id: { type: "integer", notNull: true, references: "friends", onDelete: "CASCADE" },
    wanted_release_id: { type: "varchar(255)", notNull: true },
    owned_release_id: { type: "varchar(255)", notNull: true },
    master_id: { type: "bigint", notNull: true },
    status: { type: "text", notNull: true, default: "pending" },
    /** The pairs the promotion used, as `[{from, to}]` track IDs. */
    pairs: { type: "jsonb" },
    /** Row counts per table, as the promote returned them. */
    result: { type: "jsonb" },
    /** The wanted album as it was when promoted, for when the promotion removed it. */
    wanted_album: { type: "jsonb" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    decided_at: { type: "timestamptz" },
  });
  pgm.addConstraint("album_promotions", "album_promotions_status_check", {
    check: "status IN ('pending', 'promoted', 'kept')",
  });
  pgm.addConstraint("album_promotions", "album_promotions_pair_key", {
    unique: ["friend_id", "wanted_release_id", "owned_release_id"],
  });
  pgm.createIndex("album_promotions", ["friend_id", "status"]);
};

export const down = (pgm) => {
  pgm.dropTable("album_promotions");
};
