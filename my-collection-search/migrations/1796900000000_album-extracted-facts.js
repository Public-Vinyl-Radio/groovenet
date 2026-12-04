/**
 * Album facts extracted by a local model (#1334): scene, region, vocals,
 * instrumentation and notable facts, each citing its source and passage.
 *
 * - `local_model_settings`: one row (id = 1), off by default. Nothing is sent
 *   to a model while `enabled` is false, and never anywhere but `OLLAMA_URL`.
 * - `album_fact_extractions`: one row per Discogs **release**, with what made
 *   the result: model, model digest, prompt hash, options and the hash of the
 *   inputs, so a rerun with the same inputs, model and prompt does nothing.
 *   Keyed by release, not master: the inputs include the release notes, which
 *   differ between pressings of one master, and each fact cites its passage, so
 *   a fact read from one pressing's notes must not appear on another pressing.
 *   Two copies of one release (in one library or two) share the row, as their
 *   text is the same. Release IDs are global; only numeric Discogs IDs qualify.
 * - `album_extracted_facts`: one row per fact. `value_key` is the normalised
 *   extracted value, which is how a re-extraction finds a fact the owner edited
 *   (`edited_value`, status `edited`) or hid (status `hidden`): those rows are
 *   kept, and the model's rows are replaced around them.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE local_model_settings (
      id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      enabled boolean NOT NULL DEFAULT false,
      updated_at timestamptz NOT NULL DEFAULT current_timestamp
    );
    INSERT INTO local_model_settings (id, enabled) VALUES (1, false);

    CREATE TABLE album_fact_extractions (
      discogs_release_id bigint PRIMARY KEY CHECK (discogs_release_id > 0),
      status text NOT NULL CHECK (status IN ('extracted', 'no_input', 'failed')),
      input_hash text NOT NULL,
      model text,
      model_digest text,
      prompt_hash text,
      options jsonb,
      dropped integer NOT NULL DEFAULT 0 CHECK (dropped >= 0),
      duration_ms integer CHECK (duration_ms >= 0),
      error text,
      extracted_at timestamptz NOT NULL DEFAULT current_timestamp,
      CONSTRAINT album_fact_extractions_recorded CHECK (
        status = 'no_input'
        OR num_nonnulls(model, model_digest, prompt_hash, options) = 4
      )
    );
    CREATE INDEX album_fact_extractions_timing
      ON album_fact_extractions (model, extracted_at DESC) WHERE status = 'extracted';

    CREATE TABLE album_extracted_facts (
      id serial PRIMARY KEY,
      discogs_release_id bigint NOT NULL
        REFERENCES album_fact_extractions(discogs_release_id) ON DELETE CASCADE,
      field text NOT NULL
        CHECK (field IN ('scene', 'region', 'vocals', 'instrumentation', 'notable')),
      extracted_value text NOT NULL,
      value_key text NOT NULL,
      edited_value text,
      status text NOT NULL DEFAULT 'extracted'
        CHECK (status IN ('extracted', 'edited', 'hidden')),
      source text NOT NULL
        CHECK (source IN ('discogs_notes', 'wikipedia_album', 'wikipedia_artist')),
      source_name text,
      source_url text,
      passage text NOT NULL,
      position integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT current_timestamp,
      UNIQUE (discogs_release_id, field, value_key),
      CONSTRAINT album_extracted_facts_edited CHECK (status <> 'edited' OR edited_value IS NOT NULL)
    );
  `);
};

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
export const down = (pgm) => {
  pgm.sql(`
    DROP TABLE album_extracted_facts;
    DROP TABLE album_fact_extractions;
    DROP TABLE local_model_settings;
  `);
};
