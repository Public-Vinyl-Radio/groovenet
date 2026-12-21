/**
 * Banner notifications for the iOS app (#1577, epic #1576).
 *
 * `notification_targets`: where a household profile's banners go. One row per
 * address (an APNs device token for now), keyed to the household token the
 * device paired with (`api_token_id`), so revoking that token takes its targets
 * with it. `channel` leaves room for later channels (#1580). Kept apart from
 * `now_playing_push_tokens`: those are lock-screen session tokens with another
 * topic and push type.
 *
 * `notifications`: the outbox. A trigger inserts a row; the drainer timer in
 * every app process claims due rows with FOR UPDATE SKIP LOCKED, so both
 * blue/green colours can run it at once (#1477) and each row is sent once.
 * `next_attempt_at` spaces out retries; `failed_at` marks a row given up on.
 * A dedupe key is unique per profile among rows still waiting to go.
 *
 * Additive: the previous release neither reads nor writes either table.
 */
export const up = (pgm) =>
  pgm.sql(`
  CREATE TABLE notification_targets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    api_token_id uuid NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,
    channel text NOT NULL CHECK (channel IN ('apns')),
    address text NOT NULL UNIQUE,
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX notification_targets_user ON notification_targets (user_id) WHERE enabled;
  CREATE INDEX notification_targets_device ON notification_targets (api_token_id);

  CREATE TABLE notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category text NOT NULL CHECK (category ~ '^[a-z][a-z0-9_]{0,63}$'),
    title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    body text NOT NULL CHECK (length(body) <= 1000),
    deep_link text CHECK (length(deep_link) <= 2048),
    dedupe_key text CHECK (length(dedupe_key) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz,
    failed_at timestamptz,
    attempts integer NOT NULL DEFAULT 0,
    last_error text
  );
  -- One waiting row per profile and dedupe key; a sent or abandoned one frees the key.
  CREATE UNIQUE INDEX notifications_dedupe_unsent
    ON notifications (user_id, dedupe_key)
    WHERE dedupe_key IS NOT NULL AND sent_at IS NULL AND failed_at IS NULL;
  -- What the drainer scans: rows still waiting, by when they are due.
  CREATE INDEX notifications_due
    ON notifications (next_attempt_at)
    WHERE sent_at IS NULL AND failed_at IS NULL;
`);

export const down = (pgm) => {
  pgm.dropTable("notifications");
  pgm.dropTable("notification_targets");
};
