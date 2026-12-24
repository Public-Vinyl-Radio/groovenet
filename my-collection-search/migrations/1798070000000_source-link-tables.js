export const shorthands = undefined;

/**
 * Source links as tables (#1675, design `docs/design/download-providers.md` §8.1,
 * step 1 only): `track_links` and `album_links`, one primary link per kind plus any
 * number of alternates.
 *
 * `apple_music_url`, `youtube_url` and `soundcloud_url` stay the writers' truth for
 * now, so the table is filled from them and kept in step by a trigger: the previous
 * release, which writes only the columns, stays consistent (#1477). Only
 * `origin = 'column'` rows are touched by the trigger, so a later writer's rows
 * (`manual`, `enrichment`, `provider:<id>`) are never overwritten by a column write.
 */

/** The legacy columns, as `kind` → column. */
export const LEGACY_LINK_COLUMNS = {
  apple_music: "apple_music_url",
  youtube: "youtube_url",
  soundcloud: "soundcloud_url",
};

const kinds = Object.entries(LEGACY_LINK_COLUMNS);

/** Backfill: one `column` link per non-empty legacy column, all primary. */
export const BACKFILL_SQL = `
  INSERT INTO track_links (track_id, friend_id, kind, url, is_primary, origin)
  SELECT t.track_id, t.friend_id, v.kind, btrim(v.url), true, 'column'
    FROM tracks t
   CROSS JOIN LATERAL (VALUES
${kinds.map(([kind, column]) => `     ('${kind}', t.${column})`).join(",\n")}
   ) AS v(kind, url)
   WHERE t.friend_id IS NOT NULL AND btrim(v.url) <> ''
  ON CONFLICT DO NOTHING
`;

const mirrorOne = (kind, column) => `
  IF TG_OP = 'INSERT' OR NEW.${column} IS DISTINCT FROM OLD.${column} THEN
    new_url := NULLIF(btrim(COALESCE(NEW.${column}, '')), '');
    DELETE FROM track_links
     WHERE track_id = NEW.track_id AND friend_id = NEW.friend_id
       AND kind = '${kind}' AND origin = 'column'
       AND url IS DISTINCT FROM new_url;
    IF new_url IS NOT NULL THEN
      INSERT INTO track_links (track_id, friend_id, kind, url, is_primary, origin)
      VALUES (
        NEW.track_id, NEW.friend_id, '${kind}', new_url,
        NOT EXISTS (
          SELECT 1 FROM track_links
           WHERE track_id = NEW.track_id AND friend_id = NEW.friend_id
             AND kind = '${kind}' AND is_primary
        ),
        'column'
      )
      ON CONFLICT (track_id, friend_id, kind, url) DO NOTHING;
    END IF;
  END IF;`;

export const MIRROR_FUNCTION_SQL = `
  CREATE FUNCTION tracks_mirror_source_links() RETURNS trigger AS $fn$
  DECLARE
    new_url text;
  BEGIN
    IF NEW.friend_id IS NULL THEN
      RETURN NULL;
    END IF;
${kinds.map(([kind, column]) => mirrorOne(kind, column)).join("\n")}
    RETURN NULL;
  END;
  $fn$ LANGUAGE plpgsql
`;

export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE track_links (
      id          bigserial PRIMARY KEY,
      track_id    varchar(255) NOT NULL,
      friend_id   integer NOT NULL,
      kind        text NOT NULL,
      url         text NOT NULL,
      external_id text,
      is_primary  boolean NOT NULL DEFAULT true,
      origin      text NOT NULL,
      confidence  real,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY (track_id, friend_id) REFERENCES tracks (track_id, friend_id) ON DELETE CASCADE,
      UNIQUE (track_id, friend_id, kind, url)
    );
    CREATE UNIQUE INDEX track_links_one_primary_per_kind
      ON track_links (track_id, friend_id, kind) WHERE is_primary;

    CREATE TABLE album_links (
      id          bigserial PRIMARY KEY,
      release_id  varchar(255) NOT NULL,
      friend_id   integer NOT NULL,
      kind        text NOT NULL,
      url         text NOT NULL,
      external_id text,
      is_primary  boolean NOT NULL DEFAULT true,
      origin      text NOT NULL,
      confidence  real,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY (release_id, friend_id) REFERENCES albums (release_id, friend_id) ON DELETE CASCADE,
      UNIQUE (release_id, friend_id, kind, url)
    );
    CREATE UNIQUE INDEX album_links_one_primary_per_kind
      ON album_links (release_id, friend_id, kind) WHERE is_primary;
  `);
  pgm.sql(BACKFILL_SQL);
  pgm.sql(MIRROR_FUNCTION_SQL);
  pgm.sql(`
    CREATE TRIGGER tracks_mirror_source_links
      AFTER INSERT OR UPDATE OF ${kinds.map(([, column]) => column).join(", ")} ON tracks
      FOR EACH ROW EXECUTE FUNCTION tracks_mirror_source_links()
  `);
};

export const down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS tracks_mirror_source_links ON tracks;
    DROP FUNCTION IF EXISTS tracks_mirror_source_links();
    DROP TABLE IF EXISTS album_links;
    DROP TABLE IF EXISTS track_links;
  `);
};
