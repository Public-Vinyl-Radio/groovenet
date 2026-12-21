/**
 * Per-category banner preferences (#1579, epic #1576): one row per household
 * profile and category the profile chose. A category with no row follows the
 * default in the registry (`NOTIFICATION_CATEGORIES`), so the shipped
 * categories stay on and a later one stays off until opted in.
 *
 * Additive: the previous release neither reads nor writes this table.
 */
export const up = (pgm) =>
  pgm.sql(`
  CREATE TABLE notification_preferences (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category text NOT NULL CHECK (category ~ '^[a-z][a-z0-9_]{0,63}$'),
    enabled boolean NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, category)
  );
`);

export const down = (pgm) => pgm.dropTable("notification_preferences");
