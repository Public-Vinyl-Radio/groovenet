/**
 * Album of the day, Today's picks screen (#1644): records when a pick's card
 * was first opened, on iOS or the web. It is an extra signal beside `hit_at`
 * (opened and spun, against opened only) and never feeds the hit rate. Null
 * until opened.
 *
 * Additive: a nullable column. The previous release neither reads nor writes
 * it, and its inserts leave it null.
 */
export const up = (pgm) =>
  pgm.sql(`
  ALTER TABLE album_of_the_day_picks ADD COLUMN opened_at timestamptz;
`);

export const down = (pgm) =>
  pgm.sql(`
  ALTER TABLE album_of_the_day_picks DROP COLUMN opened_at;
`);
