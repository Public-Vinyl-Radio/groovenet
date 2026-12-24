/**
 * Bandcamp lookups for wanted albums (#1397, epic #1383): the last result per
 * album (`album_bandcamp`) and the URLs the owner rejected
 * (`album_bandcamp_rejections`). Both belong in the wanted-album promotion's
 * table inventory (`albumPromotionRepository.movePromotion`).
 */
import type { AlbumBandcampDigital, AlbumBandcampPackage } from "@groovenet/contracts";
import { dbQuery, withDbTransaction } from "@/lib/serverDb";
import { canonicalUrl } from "@/lib/bandcamp/matching";

/** A claim older than this is a crashed run, and may be taken again. */
export const BANDCAMP_CLAIM_MINUTES = 15;
/** After a failed lookup the album waits this long before the job retries it. */
export const BANDCAMP_FAILURE_RETRY_HOURS = 6;

export type BandcampTarget = {
  release_id: string;
  friend_id: number;
  title: string;
  artist: string;
  /** Credited artists from `album_artists` (placeholders out, merges followed), in credit order. */
  credits: string[];
  /** Discogs track titles in order. */
  tracks: string[];
  /** The page the owner confirmed: refreshes read it again instead of searching. */
  confirmed_url: string | null;
};

export type BandcampResult = {
  status: "matched" | "possible" | "none";
  confirmed: boolean;
  url: string | null;
  title: string | null;
  artist: string | null;
  label: string | null;
  packages_known: boolean;
  vinyl: AlbumBandcampPackage[];
  digital: AlbumBandcampDigital | null;
};

export type BandcampRow = Omit<BandcampResult, "status"> & {
  release_id: string;
  friend_id: number;
  status: BandcampResult["status"] | null;
  vinyl_in_stock: boolean;
  checked_at: Date | null;
  refreshing: boolean;
  failed: boolean;
};

type RowDb = Omit<BandcampRow, "failed"> & { failed_at: Date | null };

export class AlbumBandcampRepository {
  /** The wanted album a lookup would search for; null when it isn't wanted. */
  async getTarget(releaseId: string, friendId: number): Promise<BandcampTarget | null> {
    const { rows } = await dbQuery<BandcampTarget>(
      `SELECT a.release_id, a.friend_id, a.title, a.artist,
              COALESCE((SELECT array_agg(x.name ORDER BY x.position)
                          FROM (SELECT DISTINCT ON (r.id) r.name, aa.position
                                  FROM album_artists aa
                                  CROSS JOIN LATERAL (
                                    WITH RECURSIVE chain AS (
                                      SELECT ar.id, ar.name, ar.merged_into, ar.is_placeholder, 0 AS depth
                                        FROM artists ar WHERE ar.id = aa.artist_id
                                      UNION ALL
                                      SELECT n.id, n.name, n.merged_into, n.is_placeholder, c.depth + 1
                                        FROM chain c JOIN artists n ON n.id = c.merged_into
                                       WHERE c.depth < 10)
                                    SELECT id, name FROM chain
                                     WHERE merged_into IS NULL AND NOT is_placeholder) r
                                 WHERE aa.album_id = a.id
                                 ORDER BY r.id, aa.position) x), '{}') AS credits,
              COALESCE((SELECT array_agg(t.title ORDER BY t.position)
                          FROM tracks t
                         WHERE t.release_id = a.release_id AND t.friend_id = a.friend_id
                           AND t.title <> ''), '{}') AS tracks,
              (SELECT b.url FROM album_bandcamp b
                WHERE b.release_id = a.release_id AND b.friend_id = a.friend_id
                  AND b.confirmed AND b.status = 'matched') AS confirmed_url
         FROM albums a
        WHERE a.release_id = $1 AND a.friend_id = $2 AND a.ownership = 'wanted'`,
      [releaseId, friendId],
    );
    return rows[0] ?? null;
  }

  /**
   * Wanted albums of libraries with the lookup on whose result is missing or older
   * than `intervalDays`, never-checked first, then oldest. An album that failed
   * lately, or is being looked up now, waits.
   */
  async listDue(
    intervalDays: number,
    limit: number,
  ): Promise<Array<{ release_id: string; friend_id: number }>> {
    const { rows } = await dbQuery<{ release_id: string; friend_id: number }>(
      `SELECT a.release_id, a.friend_id
         FROM albums a
         JOIN library_settings s ON s.friend_id = a.friend_id AND s.bandcamp_lookup
         LEFT JOIN album_bandcamp b ON b.release_id = a.release_id AND b.friend_id = a.friend_id
        WHERE a.ownership = 'wanted'
          AND (b.checked_at IS NULL OR b.checked_at < now() - make_interval(days => $1))
          AND (b.failed_at IS NULL OR b.failed_at < now() - make_interval(hours => $2))
          AND (b.refreshing_at IS NULL OR b.refreshing_at < now() - make_interval(mins => $3))
        ORDER BY b.checked_at ASC NULLS FIRST, a.release_id, a.friend_id
        LIMIT $4`,
      [intervalDays, BANDCAMP_FAILURE_RETRY_HOURS, BANDCAMP_CLAIM_MINUTES, limit],
    );
    return rows;
  }

  /** Claim an album for a lookup; false when one is already running (and not stale). */
  async claimRefresh(releaseId: string, friendId: number): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `INSERT INTO album_bandcamp (release_id, friend_id, refreshing_at)
       VALUES ($1, $2, now())
       ON CONFLICT (friend_id, release_id) DO UPDATE SET refreshing_at = now()
       WHERE album_bandcamp.refreshing_at IS NULL
          OR album_bandcamp.refreshing_at < now() - make_interval(mins => $3)`,
      [releaseId, friendId, BANDCAMP_CLAIM_MINUTES],
    );
    return (rowCount ?? 0) > 0;
  }

  /** The lookup failed: release the claim and remember why. Keeps the last good result. */
  async markFailed(releaseId: string, friendId: number, error: string): Promise<void> {
    await dbQuery(
      `UPDATE album_bandcamp
          SET refreshing_at = NULL, failed_at = now(), last_error = $3
        WHERE release_id = $1 AND friend_id = $2`,
      [releaseId, friendId, error.slice(0, 500)],
    );
  }

  /** A run that stopped without a result (the setting went off): release the claim only. */
  async releaseClaim(releaseId: string, friendId: number): Promise<void> {
    await dbQuery(
      `UPDATE album_bandcamp SET refreshing_at = NULL WHERE release_id = $1 AND friend_id = $2`,
      [releaseId, friendId],
    );
  }

  /** Store a finished lookup, clearing any earlier failure. */
  async saveResult(releaseId: string, friendId: number, r: BandcampResult): Promise<void> {
    const inStock = r.vinyl.some((pack) => !pack.sold_out);
    await dbQuery(
      `INSERT INTO album_bandcamp
         (release_id, friend_id, status, confirmed, url, title, artist, label, packages_known,
          vinyl, digital, vinyl_in_stock, checked_at, refreshing_at, failed_at, last_error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, now(), NULL, NULL, NULL)
       ON CONFLICT (friend_id, release_id) DO UPDATE SET
         status = EXCLUDED.status, confirmed = EXCLUDED.confirmed, url = EXCLUDED.url,
         title = EXCLUDED.title, artist = EXCLUDED.artist, label = EXCLUDED.label,
         packages_known = EXCLUDED.packages_known, vinyl = EXCLUDED.vinyl,
         digital = EXCLUDED.digital, vinyl_in_stock = EXCLUDED.vinyl_in_stock,
         checked_at = now(), refreshing_at = NULL, failed_at = NULL, last_error = NULL`,
      [
        releaseId,
        friendId,
        r.status,
        r.confirmed,
        r.url,
        r.title,
        r.artist,
        r.label,
        r.packages_known,
        JSON.stringify(r.vinyl),
        r.digital ? JSON.stringify(r.digital) : null,
        inStock,
      ],
    );
  }

  /** The album's last lookup; null before the first claim or run. */
  async getRow(releaseId: string, friendId: number): Promise<BandcampRow | null> {
    const { rows } = await dbQuery<RowDb & { refreshing: boolean }>(
      `SELECT b.release_id, b.friend_id, b.status, b.confirmed, b.url, b.title, b.artist, b.label,
              b.packages_known, b.vinyl, b.digital, b.vinyl_in_stock, b.checked_at, b.failed_at,
              (b.refreshing_at IS NOT NULL
               AND b.refreshing_at >= now() - make_interval(mins => $3)) AS refreshing
         FROM album_bandcamp b
        WHERE b.release_id = $1 AND b.friend_id = $2`,
      [releaseId, friendId, BANDCAMP_CLAIM_MINUTES],
    );
    const row = rows[0];
    if (!row) return null;
    const { failed_at, ...rest } = row;
    return { ...rest, failed: failed_at !== null };
  }

  /** URLs the owner rejected for this album, in the form `canonicalUrl` compares. */
  async listRejected(releaseId: string, friendId: number): Promise<Set<string>> {
    const { rows } = await dbQuery<{ url: string }>(
      `SELECT url FROM album_bandcamp_rejections WHERE release_id = $1 AND friend_id = $2`,
      [releaseId, friendId],
    );
    return new Set(rows.map((row) => row.url));
  }

  /** Make the owner's call on a `possible` or `matched` result stick. False when there is none. */
  async confirm(releaseId: string, friendId: number): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `UPDATE album_bandcamp SET status = 'matched', confirmed = true
        WHERE release_id = $1 AND friend_id = $2 AND status IN ('possible', 'matched')`,
      [releaseId, friendId],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Never offer this URL for this album again: it goes on the rejected list and
   * the result becomes "none" until the next refresh looks for another. False
   * when there is no match to reject.
   */
  async reject(releaseId: string, friendId: number): Promise<boolean> {
    return withDbTransaction(async (client) => {
      const { rows } = await client.query<{ url: string }>(
        `SELECT url FROM album_bandcamp
          WHERE release_id = $1 AND friend_id = $2 AND url IS NOT NULL FOR UPDATE`,
        [releaseId, friendId],
      );
      if (!rows[0]) return false;
      await client.query(
        `INSERT INTO album_bandcamp_rejections (release_id, friend_id, url)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [releaseId, friendId, canonicalUrl(rows[0].url)],
      );
      await client.query(
        `UPDATE album_bandcamp
            SET status = 'none', confirmed = false, url = NULL, title = NULL, artist = NULL,
                label = NULL, packages_known = true, vinyl = '[]'::jsonb, digital = NULL,
                vinyl_in_stock = false
          WHERE release_id = $1 AND friend_id = $2`,
        [releaseId, friendId],
      );
      return true;
    });
  }

  /** Which of these albums carry the "On Bandcamp" badge, keyed `release_id:friend_id`. */
  async getBadges(
    refs: ReadonlyArray<{ release_id: string; friend_id: number }>,
  ): Promise<Set<string>> {
    const out = new Set<string>();
    if (refs.length === 0) return out;
    const { rows } = await dbQuery<{ release_id: string; friend_id: number }>(
      `SELECT b.release_id, b.friend_id
         FROM album_bandcamp b
         JOIN unnest($1::text[], $2::int[]) AS r(release_id, friend_id)
           ON r.release_id = b.release_id AND r.friend_id = b.friend_id
         JOIN library_settings s ON s.friend_id = b.friend_id AND s.bandcamp_lookup
        WHERE b.status = 'matched' AND b.vinyl_in_stock AND b.failed_at IS NULL`,
      [refs.map((r) => r.release_id), refs.map((r) => r.friend_id)],
    );
    for (const row of rows) out.add(`${row.release_id}:${row.friend_id}`);
    return out;
  }
}

export const albumBandcampRepository = new AlbumBandcampRepository();
