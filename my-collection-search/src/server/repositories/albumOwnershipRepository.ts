/**
 * Album ownership writes (#1384). The sync rules run at the end of an import
 * that read the wantlist, in one transaction, and are idempotent: a second run
 * with the same Discogs data changes no row.
 *
 * - In the collection → `owned` (the collection wins over the wantlist).
 * - On the wantlist only → `wanted`, `wanted_at` from the want's `date_added`.
 * - `wanted`, and neither on the wantlist nor in the collection → `passed`.
 * - `passed` (or owned but sold) and on the wantlist again → `wanted`.
 *
 * Matching is by exact `release_id`; another pressing is a promotion the owner
 * confirms (#1387, `albumPromotionRepository`). Nothing here deletes a row.
 */
import type { PoolClient } from "pg";
import { dbQuery } from "@/lib/serverDb";
import type { AlbumOwnership } from "@groovenet/contracts";

type Queryable = Pick<PoolClient, "query">;

/** A want as the sync needs it: notes '' and rating 0 when Discogs has none. */
export type WantlistEntry = {
  release_id: string;
  date_added: string | null;
  notes: string;
  /** 0–5; 0 is "no rating", the same as `albums.album_rating`'s default. */
  rating: number;
};

export type OwnershipSyncCounts = {
  /** Albums that became wanted: new wants, and passed or sold ones wanted again. */
  wanted: number;
  /** Wanted or passed albums now in the collection. */
  promoted: number;
  /** Wanted albums no longer on the wantlist and not bought. */
  passed: number;
  /** Album notes / ratings written from the wantlist. */
  notes: number;
  ratings: number;
};

export class AlbumOwnershipRepository {
  /**
   * Apply the sync rules for one library. `collectionIds` is the whole
   * collection listing; `wants` the whole wantlist. Call it only when both
   * were listed completely: a partial wantlist would pass every want it missed.
   */
  async syncOwnership(
    db: Queryable,
    friendId: number,
    collectionIds: string[],
    wants: WantlistEntry[],
  ): Promise<OwnershipSyncCounts> {
    const inCollection = new Set(collectionIds);
    const wantOnly = wants.filter((w) => !inCollection.has(w.release_id));

    const promoted = await db.query(
      `UPDATE albums SET ownership = 'owned', passed_at = NULL
       WHERE friend_id = $1 AND release_id = ANY($2::text[]) AND ownership <> 'owned'`,
      [friendId, collectionIds],
    );

    // `old` is the row as it was before this statement, which is how a want
    // inserted by this import (`wanted`, no `wanted_at` yet) counts as new.
    const wanted = await db.query<{ became_wanted: boolean }>(
      `WITH input AS (
         SELECT * FROM unnest($2::text[], $3::timestamptz[]) AS i(release_id, wanted_at)
       )
       UPDATE albums a SET
         ownership = 'wanted',
         library_identifier = NULL,
         wanted_at = COALESCE(i.wanted_at, a.wanted_at, now()),
         passed_at = NULL
       FROM input i, albums old
       WHERE a.friend_id = $1 AND a.release_id = i.release_id AND old.id = a.id
         -- Passed because another pressing was bought and promoted (#1387):
         -- still on the Discogs wantlist is not a reason to want it again.
         AND NOT (a.ownership = 'passed' AND EXISTS (
           SELECT 1 FROM album_promotions p
            WHERE p.friend_id = a.friend_id AND p.wanted_release_id = a.release_id
              AND p.status = 'promoted'))
         AND (
           a.ownership <> 'wanted'
           OR a.passed_at IS NOT NULL
           OR a.wanted_at IS DISTINCT FROM COALESCE(i.wanted_at, a.wanted_at, now())
         )
       RETURNING (old.ownership <> 'wanted' OR old.wanted_at IS NULL) AS became_wanted`,
      [friendId, wantOnly.map((w) => w.release_id), wantOnly.map((w) => w.date_added)],
    );

    const passed = await db.query(
      `UPDATE albums SET ownership = 'passed', passed_at = now()
       WHERE friend_id = $1 AND ownership = 'wanted' AND NOT (release_id = ANY($2::text[]))`,
      [friendId, [...collectionIds, ...wants.map((w) => w.release_id)]],
    );

    // Notes and rating follow Discogs while the album's value is still the one
    // Discogs last sent (`discogs_want_*`), or blank before the first import.
    // An edit through any path makes them differ, and from then on the import
    // only records the new Discogs value beside it.
    const notes = await db.query<{ notes_changed: boolean; rating_changed: boolean }>(
      `WITH input AS (
         SELECT * FROM unnest($2::text[], $3::text[], $4::smallint[]) AS i(release_id, notes, rating)
       ),
       calc AS (
         SELECT a.id, i.notes, i.rating,
           CASE WHEN a.discogs_want_notes IS NULL THEN COALESCE(a.album_notes, '') = ''
                ELSE COALESCE(a.album_notes, '') = a.discogs_want_notes END AS notes_follow,
           CASE WHEN a.discogs_want_rating IS NULL THEN COALESCE(a.album_rating, 0) = 0
                ELSE COALESCE(a.album_rating, 0) = a.discogs_want_rating END AS rating_follow,
           a.album_notes AS old_notes,
           a.album_rating AS old_rating
         FROM albums a JOIN input i ON i.release_id = a.release_id
         WHERE a.friend_id = $1 AND a.ownership = 'wanted'
       )
       UPDATE albums a SET
         album_notes = CASE WHEN c.notes_follow THEN c.notes ELSE a.album_notes END,
         album_rating = CASE WHEN c.rating_follow THEN c.rating ELSE a.album_rating END,
         discogs_want_notes = c.notes,
         discogs_want_rating = c.rating
       FROM calc c
       WHERE a.id = c.id
         AND (
           a.discogs_want_notes IS DISTINCT FROM c.notes
           OR a.discogs_want_rating IS DISTINCT FROM c.rating
           OR (c.notes_follow AND a.album_notes IS DISTINCT FROM c.notes)
           OR (c.rating_follow AND a.album_rating IS DISTINCT FROM c.rating)
         )
       RETURNING
         -- Counted only when the value someone sees changes: no note is '' and no rating 0.
         (c.notes_follow AND COALESCE(c.old_notes, '') <> c.notes) AS notes_changed,
         (c.rating_follow AND COALESCE(c.old_rating, 0) <> c.rating) AS rating_changed`,
      [
        friendId,
        wantOnly.map((w) => w.release_id),
        wantOnly.map((w) => w.notes),
        wantOnly.map((w) => w.rating),
      ],
    );

    return {
      wanted: wanted.rows.filter((r) => r.became_wanted).length,
      promoted: promoted.rowCount ?? 0,
      passed: passed.rowCount ?? 0,
      notes: notes.rows.filter((r) => r.notes_changed).length,
      ratings: notes.rows.filter((r) => r.rating_changed).length,
    };
  }

  /** This library's album for a release: its ownership, or null when there is no row. */
  async getOwnership(friendId: number, releaseId: string): Promise<AlbumOwnership | null> {
    const { rows } = await dbQuery<{ ownership: AlbumOwnership }>(
      `SELECT ownership FROM albums WHERE friend_id = $1 AND release_id = $2`,
      [friendId, releaseId],
    );
    return rows[0]?.ownership ?? null;
  }

  /**
   * An album the owner just added to the Discogs wantlist from Groovenet
   * (#1416): `wanted` with the columns the sync would give it, so the next
   * import changes no row. A passed album comes back; an owned one is never
   * touched. `notes` are what Discogs now holds: they fill a blank album note,
   * and are recorded as Discogs' value either way, so an owner's own edit
   * still wins. Returns whether a row changed.
   */
  async markWanted(
    friendId: number,
    releaseId: string,
    { wantedAt, notes }: { wantedAt: string | null; notes: string },
  ): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `UPDATE albums SET
         ownership = 'wanted',
         library_identifier = NULL,
         wanted_at = COALESCE($3::timestamptz, now()),
         passed_at = NULL,
         album_notes = CASE WHEN COALESCE(album_notes, '') = '' THEN $4 ELSE album_notes END,
         album_rating = COALESCE(album_rating, 0),
         discogs_want_notes = $4,
         discogs_want_rating = 0
       WHERE friend_id = $1 AND release_id = $2 AND ownership <> 'owned'`,
      [friendId, releaseId, wantedAt, notes],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * An album the owner just took off the Discogs wantlist from Groovenet
   * (#1416): `passed`, the state the sync gives a want that left the list.
   * Notes, ratings and audio stay. Returns whether a wanted album changed.
   */
  async markPassed(friendId: number, releaseId: string): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `UPDATE albums SET ownership = 'passed', passed_at = now()
       WHERE friend_id = $1 AND release_id = $2 AND ownership = 'wanted'`,
      [friendId, releaseId],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Of `releaseIds`, those whose album in this library is wanted or passed:
   * the collection cleanup must never delete these, their tracks or their files.
   */
  async listNotOwnedReleaseIds(friendId: number, releaseIds: string[]): Promise<string[]> {
    if (releaseIds.length === 0) return [];
    const { rows } = await dbQuery<{ release_id: string }>(
      `SELECT release_id FROM albums
       WHERE friend_id = $1 AND release_id = ANY($2::text[]) AND ownership <> 'owned'`,
      [friendId, releaseIds],
    );
    return rows.map((r) => r.release_id);
  }
}

export const albumOwnershipRepository = new AlbumOwnershipRepository();
