import { dbQuery, withDbTransaction } from "@/lib/serverDb";
import { coverUrlSql } from "@/server/repositories/coverUrlSql";
import type {
  LastPlayedRow,
  PoolAlbumRow,
  RecentSpinEventRow,
} from "@/server/albumOfTheDay/candidates";
import type { OutcomeSpin } from "@/server/albumOfTheDay/outcomes";
import type { DayPick } from "@/server/albumOfTheDay/picker";

/**
 * Album of the day storage (#1627): `album_of_the_day_days` and
 * `album_of_the_day_picks`. Both blue/green colours run the timer (#1477), so
 * a day is written under an advisory lock and only once, and the push is
 * claimed with a conditional update.
 */

export type PickProfile = { userId: string; friendId: number };

export type StoredDay = {
  pick_date: string;
  user_id: string;
  friend_id: number;
  window_start: Date;
  window_end: Date;
  created_at: Date;
  notified_at: Date | null;
  notification_id: string | null;
  vinyl_spins: number | null;
  fingerprinted_spins: number | null;
  evaluated_at: Date | null;
};

export type StoredPick = {
  pick_date: string;
  slot: number;
  engine: string;
  album_id: number;
  friend_id: number;
  release_id: string;
  title: string;
  artist: string;
  sides: string[];
  side_level: boolean;
  reason: string;
  score: number | null;
  /** Why the Ollama engine took a rule-based pick instead (#1628); null otherwise. */
  fallback: string | null;
  hit_at: Date | null;
  hit_spin_session_id: number | null;
  /** When the card was first opened on iOS or the web (#1644); never feeds the hit rate. */
  opened_at: Date | null;
  /** The album's physical identifier, read live so an edit shows at once (#1644). */
  library_identifier: string | null;
  /** The album's displayed cover, read live (#1644). */
  cover_url: string | null;
};

/** Stored text the Ollama engine reads for one album (#1628). */
export type AlbumTextRow = {
  album_id: number;
  genres: string[] | null;
  styles: string[] | null;
  year: string | null;
  original_year: number | null;
  notes_text: string | null;
  wiki_extract: string | null;
  facts: string[] | null;
};

/** One pick of a finished or running day, for the stats. */
export type StatsPickRow = {
  pick_date: string;
  slot: number;
  engine: string;
  fallback: string | null;
  hit: boolean;
  /** Whether the day was evaluated after its window closed, so `hit` is final. */
  final: boolean;
};

export type StoredDayWithPicks = StoredDay & { picks: StoredPick[] };

const DAY_COLUMNS = `to_char(d.pick_date, 'YYYY-MM-DD') AS pick_date, d.user_id, d.friend_id,
  d.window_start, d.window_end, d.created_at, d.notified_at, d.notification_id,
  d.vinyl_spins, d.fingerprinted_spins, d.evaluated_at`;

const PICK_COLUMNS = `to_char(p.pick_date, 'YYYY-MM-DD') AS pick_date, p.slot, p.engine,
  p.album_id, p.friend_id, p.release_id, p.title, p.artist, p.sides, p.side_level, p.reason,
  p.score, p.fallback, p.hit_at, p.hit_spin_session_id, p.opened_at,
  NULLIF(btrim(a.library_identifier), '') AS library_identifier,
  ${coverUrlSql("a", true)} AS cover_url`;

/**
 * The one rule for which library a profile picks from (#1695): the friend row
 * its Discogs username names, else the `is_owner` profile's. Shared by the
 * timer and the read routes.
 */
const LIBRARY_JOINS_SQL = `
  LEFT JOIN friends own ON lower(own.username) = lower(u.discogs_username)
  LEFT JOIN LATERAL (
    SELECT ofr.id FROM users ou
      JOIN friends ofr ON lower(ofr.username) = lower(ou.discogs_username)
     WHERE ou.is_owner LIMIT 1
  ) owner_lib ON true`;
const LIBRARY_FRIEND_SQL = `COALESCE(own.id, owner_lib.id)`;

type Query = typeof dbQuery;

async function picksFor(query: Query, userId: string, dates: string[]) {
  if (!dates.length) return new Map<string, StoredPick[]>();
  const { rows } = await query<StoredPick>(
    `SELECT ${PICK_COLUMNS} FROM album_of_the_day_picks p
      JOIN albums a ON a.id = p.album_id
      WHERE p.user_id = $1 AND p.pick_date = ANY($2::date[])
      ORDER BY p.pick_date DESC, p.slot`,
    [userId, dates],
  );
  const byDate = new Map<string, StoredPick[]>();
  for (const row of rows) {
    const list = byDate.get(row.pick_date) ?? [];
    list.push(row);
    byDate.set(row.pick_date, list);
  }
  return byDate;
}

async function attachPicks(query: Query, userId: string, days: StoredDay[]) {
  const picks = await picksFor(
    query,
    userId,
    days.map((d) => d.pick_date),
  );
  return days.map((d) => ({ ...d, picks: picks.get(d.pick_date) ?? [] }));
}

export const albumOfTheDayRepository = {
  /**
   * Every profile that resolves to a library (#1695): its own, by Discogs
   * username, else the owner's. A profile with neither is left out.
   */
  async listPickProfiles(): Promise<PickProfile[]> {
    const { rows } = await dbQuery<{ user_id: string; friend_id: number }>(
      `SELECT u.id AS user_id, ${LIBRARY_FRIEND_SQL} AS friend_id
         FROM users u ${LIBRARY_JOINS_SQL}
        WHERE ${LIBRARY_FRIEND_SQL} IS NOT NULL
        ORDER BY u.is_owner DESC, u.created_at, u.id`,
    );
    return rows.map((r) => ({ userId: r.user_id, friendId: r.friend_id }));
  },

  /** The library one profile picks from (same rule as `listPickProfiles`), or null. */
  async resolveLibraryFriendId(userId: string): Promise<number | null> {
    const { rows } = await dbQuery<{ friend_id: number | null }>(
      `SELECT ${LIBRARY_FRIEND_SQL} AS friend_id
         FROM users u ${LIBRARY_JOINS_SQL}
        WHERE u.id = $1`,
      [userId],
    );
    return rows[0]?.friend_id ?? null;
  },

  /** Owned albums of the formats asked for, with at least `minTracks` tracks. */
  async listPoolAlbums(
    friendId: number,
    userId: string,
    { formats, minTracks }: { formats: string[]; minTracks: number },
  ): Promise<PoolAlbumRow[]> {
    const { rows } = await dbQuery<PoolAlbumRow>(
      `SELECT a.id AS album_id, a.release_id, a.friend_id, a.title, a.artist, a.label,
              a.date_added, NULLIF(a.album_rating, 0)::float AS album_rating,
              r.avg_track_rating, t.tracks
         FROM albums a
         CROSS JOIN LATERAL (
           SELECT COALESCE(json_agg(json_build_object('track_id', t.track_id, 'position', t.position)
                    ORDER BY t.track_id), '[]'::json) AS tracks,
                  count(*) AS n
             FROM tracks t
            WHERE t.release_id = a.release_id AND t.friend_id = a.friend_id
         ) t
         LEFT JOIN LATERAL (
           SELECT avg(tr.rating)::float AS avg_track_rating
             FROM track_ratings tr
             JOIN tracks t2 ON t2.track_id = tr.track_id AND t2.friend_id = tr.friend_id
            WHERE tr.user_id = $2 AND t2.release_id = a.release_id AND t2.friend_id = a.friend_id
         ) r ON true
        WHERE a.friend_id = $1
          AND a.ownership = 'owned'
          AND lower(a.format) = ANY($3::text[])
          AND t.n >= GREATEST($4::int, 1)
        ORDER BY a.id`,
      [friendId, userId, formats, minTracks],
    );
    return rows;
  },

  /** The latest spin per release and medium, ever. */
  async listLastPlayed(friendId: number): Promise<LastPlayedRow[]> {
    const { rows } = await dbQuery<LastPlayedRow>(
      `SELECT release_id, medium, max(played_at) AS last_played_at
         FROM spin_sessions WHERE friend_id = $1
        GROUP BY release_id, medium`,
      [friendId],
    );
    return rows;
  },

  /** Track spins since `since`, with the side each was logged under. */
  async listSpinEventsSince(friendId: number, since: Date): Promise<RecentSpinEventRow[]> {
    const { rows } = await dbQuery<RecentSpinEventRow>(
      `SELECT e.release_id, e.track_id, e.side_key, e.played_at, s.medium
         FROM track_spin_events e
         JOIN spin_sessions s ON s.id = e.session_id
        WHERE e.friend_id = $1 AND e.played_at >= $2`,
      [friendId, since],
    );
    return rows;
  },

  /**
   * What the Ollama engine reads about each album: genres, years, the album's
   * Wikipedia summary (by master, else release) or the Discogs notes, and the
   * extracted facts that aren't hidden (owner edits win). Release ids that
   * aren't Discogs numbers have no facts or summary.
   */
  async listAlbumText(albumIds: number[]): Promise<AlbumTextRow[]> {
    if (!albumIds.length) return [];
    const { rows } = await dbQuery<AlbumTextRow>(
      `SELECT a.id AS album_id, a.genres, a.styles, a.year, a.original_year,
              f.notes_text, w.extract AS wiki_extract,
              COALESCE((
                SELECT json_agg(COALESCE(x.edited_value, x.extracted_value) ORDER BY x.id)
                  FROM album_extracted_facts x
                 WHERE x.discogs_release_id = a.release_id::bigint AND x.status <> 'hidden'
              ), '[]'::json) AS facts
         FROM albums a
         LEFT JOIN album_release_facts f ON f.album_id = a.id
         LEFT JOIN album_open_data o
           ON (f.master_id IS NOT NULL AND o.discogs_master_id = f.master_id)
           OR (f.master_id IS NULL AND o.discogs_release_id = a.release_id::bigint)
         LEFT JOIN album_wiki_summaries w ON w.album_open_data_id = o.id AND NOT w.hidden
        WHERE a.id = ANY($1::int[]) AND a.release_id ~ '^[1-9][0-9]{0,17}$'
       UNION ALL
       SELECT a.id, a.genres, a.styles, a.year, a.original_year, NULL, NULL, '[]'::json
         FROM albums a
        WHERE a.id = ANY($1::int[]) AND a.release_id !~ '^[1-9][0-9]{0,17}$'`,
      [albumIds],
    );
    return rows;
  },

  /** Lower-cased artists picked on dates in [from, before). */
  async listRecentPickArtists(userId: string, from: string, before: string): Promise<string[]> {
    const { rows } = await dbQuery<{ artist: string }>(
      `SELECT DISTINCT lower(trim(artist)) AS artist FROM album_of_the_day_picks
        WHERE user_id = $1 AND pick_date >= $2::date AND pick_date < $3::date`,
      [userId, from, before],
    );
    return rows.map((r) => r.artist);
  },

  async findDay(userId: string, date: string): Promise<StoredDayWithPicks | null> {
    const { rows } = await dbQuery<StoredDay>(
      `SELECT ${DAY_COLUMNS} FROM album_of_the_day_days d
        WHERE d.user_id = $1 AND d.pick_date = $2::date`,
      [userId, date],
    );
    if (!rows.length) return null;
    return (await attachPicks(dbQuery, userId, rows))[0];
  },

  /**
   * Stores a day and its picks once. Under an advisory lock per profile and
   * date, a second writer (the other colour) finds the first one's rows and
   * returns those instead: `created: false`. The window is computed here, in
   * the install's zone: `listenUntil` on the date to `listenUntil` the next day.
   */
  async insertDay(input: {
    userId: string;
    friendId: number;
    date: string;
    listenUntilMinutes: number;
    timeZone: string;
    picks: DayPick[];
  }): Promise<{ created: boolean; day: StoredDayWithPicks }> {
    return withDbTransaction(async (client) => {
      const query = ((text: string, values?: unknown[]) =>
        client.query(text, values)) as unknown as Query;
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `album_of_the_day:${input.userId}:${input.date}`,
      ]);
      const existing = await client.query<StoredDay>(
        `SELECT ${DAY_COLUMNS} FROM album_of_the_day_days d
          WHERE d.user_id = $1 AND d.pick_date = $2::date`,
        [input.userId, input.date],
      );
      if (existing.rows.length) {
        return {
          created: false,
          day: (await attachPicks(query, input.userId, existing.rows))[0],
        };
      }
      const inserted = await client.query<StoredDay>(
        `INSERT INTO album_of_the_day_days AS d (pick_date, user_id, friend_id, window_start, window_end)
         VALUES ($1::date, $2, $3,
                 ($1::date + make_interval(mins => $4)) AT TIME ZONE $5,
                 ($1::date + 1 + make_interval(mins => $4)) AT TIME ZONE $5)
         RETURNING ${DAY_COLUMNS}`,
        [input.date, input.userId, input.friendId, input.listenUntilMinutes, input.timeZone],
      );
      for (const pick of input.picks) {
        await client.query(
          `INSERT INTO album_of_the_day_picks
             (pick_date, user_id, slot, engine, album_id, friend_id, release_id, title, artist,
              sides, side_level, reason, score, fallback)
           VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            input.date,
            input.userId,
            pick.slot,
            pick.engine,
            pick.albumId,
            pick.friendId,
            pick.releaseId,
            pick.title,
            pick.artist,
            pick.sides,
            pick.sideLevel,
            pick.reason,
            pick.score,
            pick.fallback ?? null,
          ],
        );
      }
      return {
        created: true,
        day: (await attachPicks(query, input.userId, inserted.rows))[0],
      };
    });
  },

  /**
   * Marks a pick's card as opened, once: a later open keeps the first time.
   * Returns when it was first opened, or null when the day has no such pick.
   */
  async markOpened(userId: string, date: string, slot: number): Promise<Date | null> {
    const { rows } = await dbQuery<{ opened_at: Date }>(
      `UPDATE album_of_the_day_picks SET opened_at = COALESCE(opened_at, now())
        WHERE user_id = $1 AND pick_date = $2::date AND slot = $3
        RETURNING opened_at`,
      [userId, date, slot],
    );
    return rows.length ? new Date(rows[0].opened_at) : null;
  },

  /** Claims the day's push; true for exactly one caller. */
  async claimPush(userId: string, date: string): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `UPDATE album_of_the_day_days SET notified_at = now()
        WHERE user_id = $1 AND pick_date = $2::date AND notified_at IS NULL`,
      [userId, date],
    );
    return (rowCount ?? 0) > 0;
  },

  /** Gives a claim back when queuing failed, so the next tick tries again. */
  async releasePush(userId: string, date: string): Promise<void> {
    await dbQuery(
      `UPDATE album_of_the_day_days SET notified_at = NULL
        WHERE user_id = $1 AND pick_date = $2::date AND notification_id IS NULL`,
      [userId, date],
    );
  },

  async setNotificationId(userId: string, date: string, id: string): Promise<void> {
    await dbQuery(
      `UPDATE album_of_the_day_days SET notification_id = $3
        WHERE user_id = $1 AND pick_date = $2::date`,
      [userId, date, id || null],
    );
  },

  /** Days whose window has opened and that weren't evaluated after it closed. */
  async listDueDays(userId: string, now: Date): Promise<StoredDayWithPicks[]> {
    const { rows } = await dbQuery<StoredDay>(
      `SELECT ${DAY_COLUMNS} FROM album_of_the_day_days d
        WHERE d.user_id = $1 AND d.window_start <= $2
          AND (d.evaluated_at IS NULL OR d.evaluated_at < d.window_end)
        ORDER BY d.pick_date`,
      [userId, now],
    );
    return attachPicks(dbQuery, userId, rows);
  },

  async listSpinsBetween(friendId: number, start: Date, end: Date): Promise<OutcomeSpin[]> {
    const { rows } = await dbQuery<{
      id: number;
      release_id: string;
      friend_id: number;
      played_at: Date;
      medium: OutcomeSpin["medium"];
      provenance: OutcomeSpin["provenance"];
    }>(
      `SELECT id, release_id, friend_id, played_at, medium, provenance
         FROM spin_sessions
        WHERE friend_id = $1 AND played_at >= $2 AND played_at < $3`,
      [friendId, start, end],
    );
    return rows.map((r) => ({
      id: r.id,
      releaseId: r.release_id,
      friendId: r.friend_id,
      playedAt: new Date(r.played_at),
      medium: r.medium,
      provenance: r.provenance,
    }));
  },

  /** Writes a day's outcome; a pick with no hit is cleared (a spin may have been deleted). */
  async saveOutcome(
    userId: string,
    date: string,
    outcome: {
      vinylSpins: number;
      fingerprintedSpins: number;
      hits: Array<{ slot: number; spinId: number; at: Date }>;
    },
    now: Date,
  ): Promise<void> {
    await withDbTransaction(async (client) => {
      await client.query(
        `UPDATE album_of_the_day_days
            SET vinyl_spins = $3, fingerprinted_spins = $4, evaluated_at = $5
          WHERE user_id = $1 AND pick_date = $2::date`,
        [userId, date, outcome.vinylSpins, outcome.fingerprintedSpins, now],
      );
      await client.query(
        `UPDATE album_of_the_day_picks SET hit_at = NULL, hit_spin_session_id = NULL
          WHERE user_id = $1 AND pick_date = $2::date`,
        [userId, date],
      );
      await client.query(
        `UPDATE album_of_the_day_picks p
            SET hit_at = h.at, hit_spin_session_id = h.spin_id
           FROM unnest($3::int[], $4::int[], $5::timestamptz[]) AS h(slot, spin_id, at)
          WHERE p.user_id = $1 AND p.pick_date = $2::date AND p.slot = h.slot`,
        [
          userId,
          date,
          outcome.hits.map((h) => h.slot),
          outcome.hits.map((h) => h.spinId),
          outcome.hits.map((h) => h.at),
        ],
      );
    });
  },

  /** The picks of days in [from, to], for the stats; `hit` is only final once its day was evaluated. */
  async listStatsPicks(userId: string, from: string, to: string): Promise<StatsPickRow[]> {
    const { rows } = await dbQuery<StatsPickRow>(
      `SELECT to_char(p.pick_date, 'YYYY-MM-DD') AS pick_date, p.slot, p.engine, p.fallback,
              (p.hit_at IS NOT NULL) AS hit,
              (d.evaluated_at IS NOT NULL AND d.evaluated_at >= d.window_end) AS final
         FROM album_of_the_day_picks p
         JOIN album_of_the_day_days d ON d.user_id = p.user_id AND d.pick_date = p.pick_date
        WHERE p.user_id = $1 AND p.pick_date BETWEEN $2::date AND $3::date
        ORDER BY p.pick_date, p.slot`,
      [userId, from, to],
    );
    return rows;
  },

  /** The date of the profile's first stored pick, or null. */
  async firstPickDate(userId: string): Promise<{ date: string; friendId: number } | null> {
    const { rows } = await dbQuery<{ pick_date: string; friend_id: number }>(
      `SELECT to_char(pick_date, 'YYYY-MM-DD') AS pick_date, friend_id
         FROM album_of_the_day_days WHERE user_id = $1 ORDER BY pick_date LIMIT 1`,
      [userId],
    );
    return rows.length ? { date: rows[0].pick_date, friendId: rows[0].friend_id } : null;
  },

  /**
   * Listening days (dates, in the install's zone, a day running from
   * `listenUntilMinutes` to the same time next morning) that had a vinyl spin,
   * for spins played in [from, to). Digital plays don't count.
   */
  async listVinylDays(
    friendId: number,
    from: Date,
    to: Date,
    timeZone: string,
    listenUntilMinutes: number,
  ): Promise<string[]> {
    const { rows } = await dbQuery<{ day: string }>(
      `SELECT DISTINCT to_char(((played_at AT TIME ZONE $4) - make_interval(mins => $5))::date, 'YYYY-MM-DD') AS day
         FROM spin_sessions
        WHERE friend_id = $1 AND medium = 'vinyl' AND played_at >= $2 AND played_at < $3
        ORDER BY day`,
      [friendId, from, to, timeZone, listenUntilMinutes],
    );
    return rows.map((r) => r.day);
  },

  /** Days in [from, to], newest first, with their picks. */
  async listDays(userId: string, from: string, to: string): Promise<StoredDayWithPicks[]> {
    const { rows } = await dbQuery<StoredDay>(
      `SELECT ${DAY_COLUMNS} FROM album_of_the_day_days d
        WHERE d.user_id = $1 AND d.pick_date BETWEEN $2::date AND $3::date
        ORDER BY d.pick_date DESC`,
      [userId, from, to],
    );
    return attachPicks(dbQuery, userId, rows);
  },
};

export type AlbumOfTheDayRepository = typeof albumOfTheDayRepository;
