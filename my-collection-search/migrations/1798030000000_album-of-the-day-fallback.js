/**
 * Album of the day, phase 2 (#1628): records why the Ollama engine fell back
 * to a rule-based pick, so the stats can count fallbacks. Null for every
 * pick that is the engine's own choice, and for every phase-1 pick.
 *
 * Additive: a nullable column. The previous release neither reads nor writes
 * it, and its inserts leave it null.
 */
export const up = (pgm) =>
  pgm.sql(`
  ALTER TABLE album_of_the_day_picks
    ADD COLUMN fallback text
    CHECK (fallback IS NULL OR fallback IN ('unavailable', 'invalid', 'error'));
`);

export const down = (pgm) =>
  pgm.sql(`
  ALTER TABLE album_of_the_day_picks DROP COLUMN fallback;
`);
