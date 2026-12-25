export const shorthands = undefined;

/**
 * Per-provider settings (#1677, design §3.6): `provider_settings (provider_id,
 * friend_id, values)` replaces the gamdl-specific columns as what a provider's
 * jobs carry as `options`. The Apple Music provider's settings are the old gamdl
 * ones under the job field names the worker already reads, copied once here.
 *
 * Additive only (#1477): `gamdl_settings` stays, and the previous release keeps
 * reading it. While both releases run, `/api/settings/gamdl` writes both tables.
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE provider_settings (
      provider_id text NOT NULL CHECK (provider_id ~ '^[a-z][a-z0-9-]{1,31}$'),
      friend_id integer NOT NULL REFERENCES friends(id) ON DELETE CASCADE ON UPDATE CASCADE,
      values jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (provider_id, friend_id)
    );
    INSERT INTO provider_settings (provider_id, friend_id, values)
    SELECT 'apple-music', friend_id, jsonb_build_object(
      'quality', audio_quality,
      'sample_rate_cap', sample_rate_cap,
      'lossless_fallback', lossless_fallback,
      'save_cover', save_cover,
      'cover_format', cover_format,
      'save_lyrics', save_lyrics,
      'lyrics_format', lyrics_format,
      'overwrite_existing', overwrite_existing,
      'skip_music_videos', skip_music_videos,
      'max_retries', max_retries
    )
    FROM gamdl_settings
    ON CONFLICT DO NOTHING;
  `);
};

export const down = (pgm) => {
  pgm.sql(`DROP TABLE provider_settings;`);
};
