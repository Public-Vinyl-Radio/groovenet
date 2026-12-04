/**
 * Estimated care and replaceable stack items (#1010).
 *
 * `record_actions.occurred_at_precision` says how exactly `occurred_at` is
 * known: `exact` (every existing row), or `month` / `year` for care done before
 * Chores existed, where only "around March 2025" is remembered. An estimate is
 * stored in `occurred_at` as the start of its UTC month or year at noon UTC
 * (the app normalises it), so it sorts and compares with exact dates, and
 * "estimated" is simply `occurred_at_precision <> 'exact'`. Estimated actions
 * count as cleaned or sleeved, but the recent-activity and cleaning-day
 * queries skip them.
 *
 * `record_care_session_items` gains a stable `id`, which a repeated removal
 * can name, and the bookkeeping to take a record out of an open stack without
 * losing track of it: `removed_at`, why (`done` or `skipped`), the ad-hoc
 * session its care was logged under, and the item that took its slot. A
 * removed item is kept, so repeating a removal is a no-op and a replacement
 * never offers it again.
 */
export const up = (pgm) => {
  pgm.addColumn("record_actions", {
    occurred_at_precision: { type: "varchar(8)", notNull: true, default: "exact" },
  });
  pgm.addConstraint("record_actions", "record_actions_occurred_at_precision_check", {
    check: "occurred_at_precision IN ('exact', 'month', 'year')",
  });

  pgm.addColumns("record_care_session_items", {
    id: { type: "serial", notNull: true },
    removed_at: { type: "timestamptz" },
    removed_reason: { type: "varchar(8)" },
    removed_session_id: {
      type: "integer",
      references: "record_care_sessions(id)",
      onDelete: "SET NULL",
    },
    replacement_item_id: { type: "integer" },
  });
  pgm.addConstraint("record_care_session_items", "record_care_session_items_id_key", {
    unique: ["id"],
  });
  pgm.addConstraint("record_care_session_items", "record_care_session_items_replacement_fkey", {
    foreignKeys: {
      columns: "replacement_item_id",
      references: "record_care_session_items(id)",
      onDelete: "SET NULL",
    },
  });
  pgm.addConstraint("record_care_session_items", "record_care_session_items_removal_check", {
    check:
      "(removed_at IS NULL AND removed_reason IS NULL) OR " +
      "(removed_at IS NOT NULL AND removed_reason IN ('done', 'skipped'))",
  });
};

export const down = (pgm) => {
  pgm.dropColumns("record_care_session_items", [
    "replacement_item_id",
    "removed_session_id",
    "removed_reason",
    "removed_at",
    "id",
  ]);
  pgm.dropColumn("record_actions", "occurred_at_precision");
};
