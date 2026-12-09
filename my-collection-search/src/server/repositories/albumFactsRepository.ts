import type { PoolClient } from "pg";
import { dbQuery } from "@/lib/serverDb";
import type { RoleClass } from "@/lib/discogs/credits";
import type {
  NoteSegment,
  ParsedCompany,
  ParsedCredit,
  ParsedReleaseFacts,
} from "@/lib/discogs/releaseFacts";
import { resolveOriginalYear } from "@/lib/discogs/releaseFacts";
import { parseStoredYear } from "@/lib/albumYear";

type Queryable = Pick<PoolClient, "query">;

export type FactsWriteOutcome = "written" | "unchanged" | "no_album";

export type AlbumFactsRow = {
  album_id: number;
  master_id: string | null;
  release_year: number | null;
  reissue_format: string[];
  notes_text: string | null;
  notes_segments: NoteSegment[];
  master_year: number | null;
};

export type AlbumCreditRow = Omit<ParsedCredit, "discogs_artist_id"> & {
  discogs_artist_id: string | null;
  role_class: RoleClass;
};

export type AlbumCompanyRow = Omit<ParsedCompany, "discogs_id"> & { discogs_id: string | null };

export type FactsBackfillCandidate = { release_id: string; friend_id: number; username: string };

/** Which albums to recompute: by id, by the masters they name, a whole library, or `all`. */
export type OriginalYearScope = {
  albumIds?: number[];
  masterIds?: number[];
  friendId?: number;
  all?: boolean;
};

export type LinkedArtist = { discogs_artist_id: string; slug: string; name: string };

/**
 * Album facts from the saved Discogs release (#1331): `album_release_facts`,
 * `album_credits`, `album_companies`, and the shared `discogs_masters` years.
 * Writes take the caller's client, so an import writes facts in the same
 * transaction as the album row.
 */
export class AlbumFactsRepository {
  /**
   * Replace one album's facts. Unchanged (same `hash`) is a no-op unless
   * `force`, which is what makes a second backfill free.
   */
  async writeFacts(
    db: Queryable,
    releaseId: string,
    friendId: number,
    facts: ParsedReleaseFacts,
    hash: string,
    { force = false }: { force?: boolean } = {},
  ): Promise<FactsWriteOutcome> {
    const { rows } = await db.query<{ id: number; source_hash: string | null }>(
      `SELECT a.id, f.source_hash
         FROM albums a LEFT JOIN album_release_facts f ON f.album_id = a.id
        WHERE a.release_id = $1 AND a.friend_id = $2`,
      [releaseId, friendId],
    );
    const album = rows[0];
    if (!album) return "no_album";
    if (!force && album.source_hash === hash) return "unchanged";

    await db.query("DELETE FROM album_credits WHERE album_id = $1", [album.id]);
    await db.query("DELETE FROM album_companies WHERE album_id = $1", [album.id]);
    if (facts.credits.length > 0) {
      const c = facts.credits;
      await db.query(
        `INSERT INTO album_credits
           (album_id, ordinal, discogs_artist_id, name, credited_as, role, role_raw,
            role_detail, role_class, tracks, track_position)
         SELECT $1, * FROM unnest($2::int[], $3::bigint[], $4::text[], $5::text[], $6::text[],
                                  $7::text[], $8::text[], $9::text[], $10::text[], $11::text[])`,
        [
          album.id,
          c.map((x) => x.ordinal),
          c.map((x) => x.discogs_artist_id),
          c.map((x) => x.name),
          c.map((x) => x.credited_as),
          c.map((x) => x.role),
          c.map((x) => x.role_raw),
          c.map((x) => x.role_detail),
          c.map((x) => x.role_class),
          c.map((x) => x.tracks),
          c.map((x) => x.track_position),
        ],
      );
    }
    if (facts.companies.length > 0) {
      const c = facts.companies;
      await db.query(
        `INSERT INTO album_companies (album_id, ordinal, entity_type, name, discogs_id, catno)
         SELECT $1, * FROM unnest($2::int[], $3::text[], $4::text[], $5::bigint[], $6::text[])`,
        [
          album.id,
          c.map((x) => x.ordinal),
          c.map((x) => x.entity_type),
          c.map((x) => x.name),
          c.map((x) => x.discogs_id),
          c.map((x) => x.catno),
        ],
      );
    }
    await db.query(
      `INSERT INTO album_release_facts
         (album_id, master_id, release_year, reissue_format, notes_text, notes_segments, source_hash, parsed_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, now())
       ON CONFLICT (album_id) DO UPDATE SET
         master_id = EXCLUDED.master_id,
         release_year = EXCLUDED.release_year,
         reissue_format = EXCLUDED.reissue_format,
         notes_text = EXCLUDED.notes_text,
         notes_segments = EXCLUDED.notes_segments,
         source_hash = EXCLUDED.source_hash,
         parsed_at = now()`,
      [
        album.id,
        facts.master_id,
        facts.release_year,
        facts.reissue_format,
        facts.notes_text,
        JSON.stringify(facts.notes_segments),
        hash,
      ],
    );
    // The master or release year may have moved with the parse.
    await this.refreshOriginalYears(db, { albumIds: [album.id] });
    return "written";
  }

  /** Albums whose release file the backfill reads: every album in scope, with its library's username. */
  async listBackfillCandidates(friendId?: number): Promise<FactsBackfillCandidate[]> {
    const { rows } = await dbQuery<FactsBackfillCandidate>(
      `SELECT a.release_id, a.friend_id, f.username
         FROM albums a JOIN friends f ON f.id = a.friend_id
        WHERE ($1::int IS NULL OR a.friend_id = $1)
        ORDER BY a.friend_id, a.id`,
      [friendId ?? null],
    );
    return rows;
  }

  /**
   * Masters the albums in scope point at with no stored year (found or not),
   * oldest album first, so a run cut short by `limit` resumes where it stopped.
   * A `listed` master (#1418) was only seen in a Discogs listing, which never
   * carries the year this needs, so it still counts as missing.
   */
  async listMissingMasters({
    friendId,
    masterIds,
    limit,
  }: { friendId?: number; masterIds?: number[]; limit?: number } = {}): Promise<number[]> {
    const { rows } = await dbQuery<{ master_id: string }>(
      `SELECT f.master_id
         FROM album_release_facts f
         JOIN albums a ON a.id = f.album_id
         LEFT JOIN discogs_masters m ON m.master_id = f.master_id
        WHERE f.master_id IS NOT NULL AND (m.master_id IS NULL OR m.status = 'listed')
          AND ($1::int IS NULL OR a.friend_id = $1)
          AND ($2::bigint[] IS NULL OR f.master_id = ANY($2))
        GROUP BY f.master_id
        ORDER BY min(a.id)
        LIMIT $3`,
      [friendId ?? null, masterIds ?? null, limit ?? null],
    );
    return rows.map((r) => Number(r.master_id));
  }

  async saveMaster(
    masterId: number,
    year: number | null,
    status: "found" | "not_found",
  ): Promise<void> {
    await dbQuery(
      `INSERT INTO discogs_masters (master_id, year, status, fetched_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (master_id) DO UPDATE
         SET year = EXCLUDED.year, status = EXCLUDED.status, fetched_at = now()`,
      [masterId, year, status],
    );
  }

  /**
   * Recompute the derived original year (#1338) of the albums in scope from
   * their master year and pressing year, by `resolveOriginalYear`. Manual years
   * are never touched. Writes only the rows that change; returns how many.
   * Called whenever an input moves: facts written, a master year fetched, the
   * album saved (its pressing year may have changed).
   */
  async refreshOriginalYears(db: Queryable, scope: OriginalYearScope): Promise<number> {
    if (
      !scope.all &&
      !scope.albumIds?.length &&
      !scope.masterIds?.length &&
      scope.friendId === undefined
    ) {
      return 0;
    }
    const { rows } = await db.query<{
      id: number;
      year: string | null;
      original_year: number | null;
      master_id: string | null;
      master_year: number | null;
    }>(
      `SELECT a.id, a.year, a.original_year, f.master_id, m.year AS master_year
         FROM albums a
         LEFT JOIN album_release_facts f ON f.album_id = a.id
         LEFT JOIN discogs_masters m ON m.master_id = f.master_id
        WHERE a.original_year_source IS DISTINCT FROM 'manual'
          AND ($1::int[] IS NULL OR a.id = ANY($1))
          AND ($2::bigint[] IS NULL OR f.master_id = ANY($2))
          AND ($3::int IS NULL OR a.friend_id = $3)`,
      [scope.albumIds ?? null, scope.masterIds ?? null, scope.friendId ?? null],
    );
    const changed = rows
      .map((row) => ({
        id: row.id,
        before: row.original_year,
        after: resolveOriginalYear({
          pressing_year: parseStoredYear(row.year),
          master_id: row.master_id === null ? null : Number(row.master_id),
          master_year: row.master_year,
        }),
      }))
      .filter((row) => row.before !== row.after);
    if (changed.length === 0) return 0;
    await db.query(
      `UPDATE albums a
          SET original_year = c.year,
              original_year_source = CASE WHEN c.year IS NULL THEN NULL ELSE 'master' END
         FROM unnest($1::int[], $2::int[]) AS c(id, year)
        WHERE a.id = c.id AND a.original_year_source IS DISTINCT FROM 'manual'`,
      [changed.map((c) => c.id), changed.map((c) => c.after)],
    );
    return changed.length;
  }

  /**
   * The album editor's original year (#1338). A year marks it `manual`, which
   * nothing derived overwrites; null hands the album back to its master year.
   */
  async setManualOriginalYear(
    db: Queryable,
    releaseId: string,
    friendId: number,
    year: number | null,
  ): Promise<void> {
    if (year !== null) {
      await db.query(
        `UPDATE albums SET original_year = $3, original_year_source = 'manual'
          WHERE release_id = $1 AND friend_id = $2`,
        [releaseId, friendId, year],
      );
      return;
    }
    const { rows } = await db.query<{ id: number }>(
      `UPDATE albums SET original_year = NULL, original_year_source = NULL
        WHERE release_id = $1 AND friend_id = $2 AND original_year_source = 'manual'
        RETURNING id`,
      [releaseId, friendId],
    );
    if (rows.length > 0) await this.refreshOriginalYears(db, { albumIds: [rows[0].id] });
  }

  async getFacts(
    releaseId: string,
    friendId: number,
  ): Promise<{ albumId: number; facts: AlbumFactsRow | null } | null> {
    const { rows } = await dbQuery<AlbumFactsRow & { id: number; parsed: boolean }>(
      `SELECT a.id, f.album_id IS NOT NULL AS parsed, f.album_id, f.master_id, f.release_year,
              f.reissue_format, f.notes_text, f.notes_segments, m.year AS master_year
         FROM albums a
         LEFT JOIN album_release_facts f ON f.album_id = a.id
         LEFT JOIN discogs_masters m ON m.master_id = f.master_id
        WHERE a.release_id = $1 AND a.friend_id = $2`,
      [releaseId, friendId],
    );
    const row = rows[0];
    if (!row) return null;
    const { id, parsed, ...facts } = row;
    return { albumId: id, facts: parsed ? facts : null };
  }

  async listCredits(albumId: number): Promise<AlbumCreditRow[]> {
    const { rows } = await dbQuery<AlbumCreditRow>(
      `SELECT ordinal, discogs_artist_id, name, credited_as, role, role_raw, role_detail,
              role_class, tracks, track_position
         FROM album_credits WHERE album_id = $1 ORDER BY ordinal`,
      [albumId],
    );
    return rows;
  }

  async listCompanies(albumId: number): Promise<AlbumCompanyRow[]> {
    const { rows } = await dbQuery<AlbumCompanyRow>(
      `SELECT ordinal, entity_type, name, discogs_id, catno
         FROM album_companies WHERE album_id = $1 ORDER BY ordinal`,
      [albumId],
    );
    return rows;
  }

  /**
   * The reconciled artists (#700) behind these Discogs artist ids, through any
   * merge redirect, that have a page worth opening in this library: credited
   * on one of its albums or tracks. Placeholders never link.
   */
  async linkedArtists(discogsArtistIds: number[], friendId: number): Promise<LinkedArtist[]> {
    if (discogsArtistIds.length === 0) return [];
    const { rows } = await dbQuery<LinkedArtist>(
      `
      WITH RECURSIVE chain AS (
        SELECT ar.discogs_artist_id AS requested, ar.id, ar.merged_into, 0 AS depth
          FROM artists ar WHERE ar.discogs_artist_id = ANY($1::bigint[])
        UNION ALL
        SELECT c.requested, ar.id, ar.merged_into, c.depth + 1
          FROM chain c JOIN artists ar ON ar.id = c.merged_into
         WHERE c.depth < 20
      )
      SELECT c.requested::text AS discogs_artist_id, ar.slug, ar.name
        FROM chain c JOIN artists ar ON ar.id = c.id
       WHERE c.merged_into IS NULL
         AND NOT ar.is_placeholder
         AND (EXISTS (SELECT 1 FROM album_artists aa JOIN albums a ON a.id = aa.album_id
                       WHERE aa.artist_id = ar.id AND a.friend_id = $2)
              OR EXISTS (SELECT 1 FROM track_artists ta
                          WHERE ta.artist_id = ar.id AND ta.friend_id = $2))
      `,
      [discogsArtistIds, friendId],
    );
    return rows;
  }

  /** Which of these releases this library holds, with their titles, for note links. */
  async libraryReleases(
    releaseIds: number[],
    friendId: number,
  ): Promise<{ release_id: string; title: string }[]> {
    if (releaseIds.length === 0) return [];
    const { rows } = await dbQuery<{ release_id: string; title: string }>(
      `SELECT release_id, title FROM albums WHERE friend_id = $1 AND release_id = ANY($2::text[])`,
      [friendId, releaseIds.map(String)],
    );
    return rows;
  }
}

export const albumFactsRepository = new AlbumFactsRepository();
