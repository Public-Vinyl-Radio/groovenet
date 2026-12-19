/**
 * APNs tokens for the iOS lock-screen session of house players (#1550).
 *
 * `now_playing_push_tokens`: one row per token an iPhone reported, keyed to the
 * household token it paired with (`api_token_id`, the device) and its profile.
 * `kind` is `start` (the app's push-to-start token, one per device) or
 * `session` (one lock-screen session's update token, per player). A session
 * row the server ended keeps `ended_at` until the device reports a token for a
 * new session; pushes skip it meanwhile.
 *
 * `now_playing_push_lease`: one row naming the app process that sends the
 * pushes, so only one blue/green colour sends while both run (#1477).
 *
 * Additive: the previous release neither reads nor writes either table.
 */
export const up = (pgm) =>
  pgm.sql(`
  CREATE TABLE now_playing_push_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    api_token_id uuid NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('start', 'session')),
    token text NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]+$' AND length(token) BETWEEN 16 AND 400),
    player_id text,
    session_id text,
    server_url text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    ended_at timestamptz,
    CHECK (kind = 'start' OR (player_id IS NOT NULL AND session_id IS NOT NULL))
  );
  -- One start token per device, one update token per device and session.
  CREATE UNIQUE INDEX now_playing_push_tokens_slot
    ON now_playing_push_tokens (api_token_id, kind, COALESCE(session_id, ''));
  CREATE INDEX now_playing_push_tokens_player
    ON now_playing_push_tokens (player_id) WHERE kind = 'session';

  CREATE TABLE now_playing_push_lease (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    owner text NOT NULL,
    expires_at timestamptz NOT NULL
  );
`);

export const down = (pgm) => {
  pgm.dropTable("now_playing_push_lease");
  pgm.dropTable("now_playing_push_tokens");
};
