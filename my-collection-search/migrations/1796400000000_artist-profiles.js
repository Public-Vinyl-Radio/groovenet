/** Public artist context, shared across libraries, with field-wise manual precedence. */
export const up = (pgm) => {
  pgm.sql(`CREATE TABLE artist_profiles (
    artist_id integer PRIMARY KEY REFERENCES artists(id) ON DELETE CASCADE,
    bio text, bio_source text CHECK (bio_source IN ('discogs', 'manual')),
    image_url text, image_source text CHECK (image_source IN ('discogs', 'manual')),
    discogs_payload jsonb, fetched_at timestamptz,
    fetch_status text CHECK (fetch_status IN ('found', 'not_found'))
  )`);
};
export const down = (pgm) => pgm.dropTable("artist_profiles");
