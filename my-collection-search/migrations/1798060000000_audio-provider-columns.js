export const shorthands = undefined;

/**
 * Where a track's file came from, beyond the three downloaders (#1675, epic
 * #1665): `vinyl_master`, `import` and `provider` join the `audio_source` CHECK,
 * and `audio_provider` / `audio_provenance` say which provider and what it knew.
 *
 * Additive only (#1477): the previous release writes the five values it always
 * did, which the wider CHECK still accepts, and never reads the new columns.
 * Nothing in this release writes a new `audio_source` value yet; the contracts
 * parse one as `unknown` first, so an older CLI never fails on a track.
 */
export const up = (pgm) => {
  pgm.sql(`
    ALTER TABLE tracks DROP CONSTRAINT IF EXISTS tracks_audio_source_check;
    ALTER TABLE tracks ADD CONSTRAINT tracks_audio_source_check CHECK (
      audio_source IN (
        'apple_music', 'youtube', 'soundcloud', 'upload', 'unknown',
        'vinyl_master', 'import', 'provider'
      )
    );
  `);
  pgm.addColumns("tracks", {
    audio_provider: { type: "text" },
    audio_provenance: { type: "jsonb" },
  });
};

export const down = (pgm) => {
  pgm.dropColumns("tracks", ["audio_provider", "audio_provenance"]);
  // Rows written with a wider value would violate the old CHECK; they are
  // provenance labels, so they fall back to `unknown` rather than blocking a rollback.
  pgm.sql(`
    UPDATE tracks SET audio_source = 'unknown'
     WHERE audio_source IN ('vinyl_master', 'import', 'provider');
    ALTER TABLE tracks DROP CONSTRAINT IF EXISTS tracks_audio_source_check;
    ALTER TABLE tracks ADD CONSTRAINT tracks_audio_source_check CHECK (
      audio_source IN ('apple_music', 'youtube', 'soundcloud', 'upload', 'unknown')
    );
  `);
};
