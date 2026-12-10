/**
 * Explore on genre and style pages (#1438, epic #584): the last built result
 * per household profile and topic, so opening the tab never fetches.
 *
 * - `candidates` is the whole pool a build found, each with the Discogs facts
 *   and the parts that needed Discogs (affinity, fit, novelty). Reading it
 *   re-ranks against the library and the exploration log as they are now, so
 *   feedback ("not interested", a want) changes the list with no request.
 * - `taste` is the taste summary the build used; `build` its request count,
 *   cap and what the cap left for the next refresh.
 * - `topic_key` is the topic lower-cased and trimmed, like
 *   `exploration_events.topic_key`, so a genre and the same style typed by hand
 *   are one row.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE explore_results (
      profile_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      topic text NOT NULL CHECK (char_length(btrim(topic)) BETWEEN 1 AND 200),
      topic_key text GENERATED ALWAYS AS (lower(btrim(topic))) STORED,
      genre_id uuid REFERENCES genres(id) ON DELETE SET NULL,
      styles text[] NOT NULL DEFAULT '{}',
      candidates jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(candidates) = 'array'),
      taste jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(taste) = 'object'),
      build jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(build) = 'object'),
      built_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (profile_id, topic_key)
    );
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.dropTable("explore_results");
};
