/**
 * Album context from open sources (#1371): Wikidata and Wikipedia, behind the
 * same per-install `open_data_settings` switch as artist context (#1333).
 *
 * - `album_open_data`: one row per album *work*, not per library copy. Keyed by
 *   the Discogs master ID (the key `discogs_masters` uses), so one match serves
 *   every pressing in every library. An album without a master falls back to
 *   its Discogs release ID, also global. Exactly one of the two is set. There
 *   is no foreign key to `discogs_masters`: that table holds a master's year,
 *   fetched only with a Discogs token, while matching needs only the ID, which
 *   `album_release_facts.master_id` already has. `fetched_at`/`status` let a
 *   backfill skip fresh rows and re-match stale ones.
 * - `album_external_ids`: one row per source, with how it was matched and a
 *   confidence. Only a Discogs master match (P1954) or a single exact title
 *   match is confident; anything else is stored as a hint and never shown.
 * - `album_wiki_summaries`: the Wikipedia page summary with its article URL,
 *   revision and licence. `hidden` is the owner's removal, kept across re-fetches.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE album_open_data (
      id serial PRIMARY KEY,
      discogs_master_id bigint UNIQUE CHECK (discogs_master_id > 0),
      discogs_release_id bigint UNIQUE CHECK (discogs_release_id > 0),
      status text NOT NULL CHECK (status IN ('matched', 'unconfirmed', 'no_match')),
      fetched_at timestamptz NOT NULL DEFAULT current_timestamp,
      CONSTRAINT album_open_data_one_key CHECK (num_nonnulls(discogs_master_id, discogs_release_id) = 1)
    );

    CREATE TABLE album_external_ids (
      album_open_data_id integer NOT NULL REFERENCES album_open_data(id) ON DELETE CASCADE,
      source text NOT NULL CHECK (source IN ('wikidata', 'wikipedia', 'musicbrainz')),
      external_id text NOT NULL,
      url text,
      match_method text NOT NULL CHECK (match_method IN ('discogs_master', 'title', 'wikidata')),
      confidence real NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
      confident boolean NOT NULL,
      matched_at timestamptz NOT NULL DEFAULT current_timestamp,
      PRIMARY KEY (album_open_data_id, source)
    );
    CREATE INDEX album_external_ids_lookup ON album_external_ids (source, external_id);

    CREATE TABLE album_wiki_summaries (
      album_open_data_id integer PRIMARY KEY REFERENCES album_open_data(id) ON DELETE CASCADE,
      lang text NOT NULL,
      title text NOT NULL,
      description text,
      extract text NOT NULL,
      article_url text NOT NULL,
      revision_id bigint NOT NULL,
      license text NOT NULL,
      license_url text NOT NULL,
      hidden boolean NOT NULL DEFAULT false,
      fetched_at timestamptz NOT NULL DEFAULT current_timestamp
    );
  `);
};

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
export const down = (pgm) => {
  pgm.sql(`
    DROP TABLE album_wiki_summaries;
    DROP TABLE album_external_ids;
    DROP TABLE album_open_data;
  `);
};
