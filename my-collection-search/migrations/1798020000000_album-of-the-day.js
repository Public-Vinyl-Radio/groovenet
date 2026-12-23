/**
 * Album of the day (#1627, epic #1630): three vinyl picks a day per household
 * profile, each from a different engine, and what happened after.
 *
 * - `album_of_the_day_days`: one row per profile and local date. The listening
 *   day runs from `window_start` to `window_end` (03:00 to 03:00 by default),
 *   the vinyl-day window. `notified_at` is claimed once, so the push goes out
 *   once even while both blue/green colours run the timer (#1477). The spin
 *   counts and `evaluated_at` are filled in by the outcome pass.
 * - `album_of_the_day_picks`: one row per day and slot, unique on
 *   `(pick_date, user_id, slot)`. Slot 1 is the headline. `sides` are the free
 *   sides offered (empty when the album has no usable positions and is picked
 *   whole). `title`/`artist` are snapshots, so the artist exclusion and the
 *   history survive an edit. `hit_at` is the first fingerprinted vinyl spin of
 *   the album between the push and `window_end`.
 *
 * Additive: the previous release neither reads nor writes these tables.
 */
export const up = (pgm) =>
  pgm.sql(`
  CREATE TABLE album_of_the_day_days (
    pick_date date NOT NULL,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friend_id integer NOT NULL REFERENCES friends(id) ON DELETE CASCADE,
    window_start timestamptz NOT NULL,
    window_end timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    notified_at timestamptz,
    notification_id text,
    vinyl_spins integer,
    fingerprinted_spins integer,
    evaluated_at timestamptz,
    PRIMARY KEY (pick_date, user_id),
    CHECK (window_end > window_start)
  );

  CREATE TABLE album_of_the_day_picks (
    pick_date date NOT NULL,
    user_id uuid NOT NULL,
    slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 10),
    engine text NOT NULL CHECK (engine ~ '^[a-z][a-z0-9_]{0,63}$'),
    album_id integer NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    friend_id integer NOT NULL,
    release_id varchar(255) NOT NULL,
    title text NOT NULL,
    artist text NOT NULL,
    sides text[] NOT NULL DEFAULT '{}',
    side_level boolean NOT NULL,
    reason text NOT NULL,
    score double precision,
    created_at timestamptz NOT NULL DEFAULT now(),
    hit_at timestamptz,
    hit_spin_session_id integer REFERENCES spin_sessions(id) ON DELETE SET NULL,
    PRIMARY KEY (pick_date, user_id, slot),
    UNIQUE (pick_date, user_id, album_id),
    FOREIGN KEY (pick_date, user_id)
      REFERENCES album_of_the_day_days(pick_date, user_id) ON DELETE CASCADE
  );
  CREATE INDEX album_of_the_day_picks_user_date
    ON album_of_the_day_picks (user_id, pick_date DESC);
`);

export const down = (pgm) =>
  pgm.sql(`
  DROP TABLE album_of_the_day_picks;
  DROP TABLE album_of_the_day_days;
`);
