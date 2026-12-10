/**
 * The exploration log (#1437, epic #584): one append-only row per step of a
 * dig, per household profile (#569). Shown, viewed, wanted, dismissed and
 * passed, so taste can be read from passes as well as wants (#1438), and a
 * later chat dig can pick up where the last one stopped.
 *
 * Deliberately one plain events table: sessions, taste profiles or a history
 * page can all be derived from it later without losing anything. Rows are
 * never updated or deleted by the app; a deleted profile takes its rows with
 * it, a deleted library leaves them (`friend_id` set null).
 *
 * - `topic` is a genre id or a free-text dig name; `topic_key` is its
 *   case-folded, trimmed form, so "Afrobeat" and "afrobeat " are one topic.
 * - The subject is any of the four Discogs ids (plus our `release_id` when the
 *   record was in the library). Only a `note` may have none.
 * - Indexes serve the three reads: by profile and time, by profile and topic,
 *   and by profile and subject (one partial index per Discogs id kind).
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

const SOURCES = ["genre_explore", "mcp", "cli", "album_page", "wantlist"];
const KINDS = [
  "shown",
  "viewed",
  "wanted",
  "unwanted",
  "passed",
  "not_interested",
  "already_have",
  "note",
];
const list = (values) => values.map((v) => `'${v}'`).join(", ");

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE exploration_events (
      id bigserial PRIMARY KEY,
      profile_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      friend_id integer REFERENCES friends(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      topic text CHECK (topic IS NULL OR char_length(btrim(topic)) BETWEEN 1 AND 200),
      topic_key text GENERATED ALWAYS AS (lower(btrim(topic))) STORED,
      source text NOT NULL CHECK (source IN (${list(SOURCES)})),
      kind text NOT NULL CHECK (kind IN (${list(KINDS)})),
      discogs_master_id bigint CHECK (discogs_master_id > 0),
      discogs_release_id bigint CHECK (discogs_release_id > 0),
      discogs_artist_id bigint CHECK (discogs_artist_id > 0),
      discogs_label_id bigint CHECK (discogs_label_id > 0),
      release_id varchar(255),
      evidence jsonb CHECK (evidence IS NULL OR jsonb_typeof(evidence) = 'object'),
      CONSTRAINT exploration_events_subject CHECK (
        kind = 'note'
        OR num_nonnulls(discogs_master_id, discogs_release_id, discogs_artist_id, discogs_label_id) > 0
      )
    );

    CREATE INDEX exploration_events_profile_time
      ON exploration_events (profile_id, created_at DESC);
    CREATE INDEX exploration_events_profile_topic
      ON exploration_events (profile_id, topic_key, created_at DESC)
      WHERE topic_key IS NOT NULL;
    CREATE INDEX exploration_events_profile_master
      ON exploration_events (profile_id, discogs_master_id)
      WHERE discogs_master_id IS NOT NULL;
    CREATE INDEX exploration_events_profile_release
      ON exploration_events (profile_id, discogs_release_id)
      WHERE discogs_release_id IS NOT NULL;
    CREATE INDEX exploration_events_profile_artist
      ON exploration_events (profile_id, discogs_artist_id)
      WHERE discogs_artist_id IS NOT NULL;
    CREATE INDEX exploration_events_profile_label
      ON exploration_events (profile_id, discogs_label_id)
      WHERE discogs_label_id IS NOT NULL;
  `);
};

export const down = (pgm) => {
  pgm.dropTable("exploration_events");
};
