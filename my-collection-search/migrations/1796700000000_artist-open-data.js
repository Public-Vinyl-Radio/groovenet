/**
 * Artist context from open sources (#1333): Wikipedia, Wikidata, MusicBrainz
 * and Wikimedia Commons, opt-in per install.
 *
 * - `open_data_settings`: one row (id = 1), off by default. Nothing is fetched
 *   from an outside site while `enabled` is false.
 * - `artist_external_ids`: one row per artist and source, with how it was
 *   matched and a confidence. A name search is never confident (CHECK).
 * - `artist_wiki_summaries`: the Wikipedia page summary with its article URL,
 *   revision and licence. `hidden` is the owner's removal, kept across re-fetches.
 * - `artist_images`: one locally stored image per source (discogs, commons,
 *   manual), with author, licence and file page for Commons. Replaces the single
 *   image slot on `artist_profiles`, so a manual upload no longer discards the
 *   Discogs image and the page can offer a choice; existing images move here.
 * - `artist_profiles.image_choice`: the picked source ('none' hides the image);
 *   null means manual, then Discogs, then Commons.
 * - `artist_profiles.open_data_*`: when the open-data match last ran and what
 *   it found, so a backfill skips fresh rows and re-fetches stale ones.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE open_data_settings (
      id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      enabled boolean NOT NULL DEFAULT false,
      updated_at timestamptz NOT NULL DEFAULT current_timestamp
    );
    INSERT INTO open_data_settings (id, enabled) VALUES (1, false);

    CREATE TABLE artist_external_ids (
      artist_id integer NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
      source text NOT NULL CHECK (source IN ('wikipedia', 'wikidata', 'musicbrainz')),
      external_id text NOT NULL,
      url text,
      match_method text NOT NULL CHECK (match_method IN
        ('discogs_link', 'wikidata', 'musicbrainz_backlink', 'musicbrainz_link', 'name_search')),
      confidence real NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
      confident boolean NOT NULL,
      matched_at timestamptz NOT NULL DEFAULT current_timestamp,
      PRIMARY KEY (artist_id, source),
      CONSTRAINT artist_external_ids_name_search_unconfident
        CHECK (NOT (confident AND match_method = 'name_search'))
    );
    CREATE INDEX artist_external_ids_lookup ON artist_external_ids (source, external_id);

    CREATE TABLE artist_wiki_summaries (
      artist_id integer PRIMARY KEY REFERENCES artists(id) ON DELETE CASCADE,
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

    CREATE TABLE artist_images (
      artist_id integer NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
      source text NOT NULL CHECK (source IN ('discogs', 'commons', 'manual')),
      url text NOT NULL,
      source_url text,
      file_page_url text,
      author text,
      license text,
      license_url text,
      stored_at timestamptz NOT NULL DEFAULT current_timestamp,
      PRIMARY KEY (artist_id, source)
    );
    INSERT INTO artist_images (artist_id, source, url)
      SELECT artist_id, image_source, image_url FROM artist_profiles
      WHERE image_url IS NOT NULL AND image_source IS NOT NULL;

    ALTER TABLE artist_profiles
      ADD COLUMN image_choice text CHECK (image_choice IN ('discogs', 'commons', 'manual', 'none')),
      ADD COLUMN open_data_fetched_at timestamptz,
      ADD COLUMN open_data_status text CHECK (open_data_status IN
        ('matched', 'unconfirmed', 'no_match', 'disambiguation')),
      DROP COLUMN image_url,
      DROP COLUMN image_source;
  `);
};

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
export const down = (pgm) => {
  pgm.sql(`
    ALTER TABLE artist_profiles
      ADD COLUMN image_url text,
      ADD COLUMN image_source text CHECK (image_source IN ('discogs', 'manual'));
    UPDATE artist_profiles p SET image_url = i.url, image_source = i.source
      FROM (
        SELECT DISTINCT ON (artist_id) artist_id, url, source FROM artist_images
        WHERE source IN ('manual', 'discogs')
        ORDER BY artist_id, (source = 'manual') DESC
      ) i
      WHERE i.artist_id = p.artist_id;
    ALTER TABLE artist_profiles
      DROP COLUMN image_choice,
      DROP COLUMN open_data_fetched_at,
      DROP COLUMN open_data_status;
    DROP TABLE artist_images;
    DROP TABLE artist_wiki_summaries;
    DROP TABLE artist_external_ids;
    DROP TABLE open_data_settings;
  `);
};
