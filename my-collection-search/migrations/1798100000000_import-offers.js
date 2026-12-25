export const shorthands = undefined;

/**
 * Files an import provider has offered (#1679, epic #1665, design §5.1): one row per
 * (provider, library, content hash), so a file is offered once however often the
 * folder is scanned, and the Imports review list has something to read.
 *
 * Additive only (#1477): nothing in the previous release reads or writes it.
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE import_offers (
      id bigserial PRIMARY KEY,
      provider text NOT NULL,
      friend_id integer NOT NULL,
      sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
      file_path text NOT NULL,
      size_bytes bigint NOT NULL,
      duration_seconds real,
      format text NOT NULL,
      tags jsonb NOT NULL DEFAULT '{}'::jsonb,
      status text NOT NULL CHECK (status IN ('accepted', 'review', 'attached', 'skipped', 'failed')),
      match_method text,
      reason text,
      track_id text,
      policy text NOT NULL DEFAULT 'fill' CHECK (policy IN ('fill', 'replace')),
      candidates jsonb NOT NULL DEFAULT '[]'::jsonb,
      error text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (provider, friend_id, sha256)
    );
    CREATE INDEX idx_import_offers_status ON import_offers (provider, status);
  `);
};

export const down = (pgm) => {
  pgm.sql(`DROP TABLE import_offers;`);
};
