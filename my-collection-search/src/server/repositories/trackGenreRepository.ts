import { trackOriginalYearSql } from "@/lib/trackFilterSpec";
import { effectiveAlbumValuesSql } from "@/lib/genres/albumTaxonomySql";
import { dbQuery, withDbTransaction } from "@/lib/serverDb";
import { normalizeGenreName } from "@/lib/genres/normalization";

export type TrackGenreSource = "manual" | "enrichment" | "reconciliation";

export type ResolvedGenreRefs = {
  /** Distinct taxonomy ids, in the order they were first referenced. */
  ids: string[];
  /** References that match no id, canonical name or alias, as sent. */
  unknown: string[];
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Select-list expression giving a track row its taxonomy genres as a JSON
 * array (never null), so reads carry them without a second round trip.
 * Also the album-level fields every track read carries: the album's effective
 * genres and styles, its `original_year` (#1338) and its ownership (#1384).
 * `alias` is the `tracks` alias in the surrounding query.
 */
export function trackGenresSelectSql(alias = "t", sourceAlias = alias): string {
  return `COALESCE((
    SELECT json_agg(json_build_object(
      'id', g.id, 'name', g.name, 'slug', g.slug,
      'parent_id', g.parent_id, 'parent_name', gp.name
    ) ORDER BY g.name)
    FROM track_genres tg
    JOIN genres g ON g.id = tg.genre_id
    LEFT JOIN genres gp ON gp.id = g.parent_id
    WHERE tg.track_id = ${alias}.track_id AND tg.friend_id = ${alias}.friend_id
  ), '[]'::json) AS track_genres,
  ${effectiveAlbumValuesSql(alias, "genres", `${sourceAlias}.genres`)} AS album_genres,
  ${effectiveAlbumValuesSql(alias, "styles", `${sourceAlias}.styles`)} AS album_styles,
  ${trackOriginalYearSql(alias)} AS original_year,
  (
    SELECT al.ownership FROM albums al
    WHERE al.release_id = ${alias}.release_id AND al.friend_id = ${alias}.friend_id
  ) AS album_ownership`;
}

/**
 * Select-list expression giving a track row its taxonomy genre ids, each
 * with its immediate parent id, as `track_genre_ids` (never null) — ids, not
 * the raw `local_tags`/`styles` strings scoring code used to compare (#486).
 * Combines the track's direct `track_genres` links with its effective album `styles`
 * resolved onto the taxonomy by name or alias, the same way `genre_normalize`
 * resolves a release's genres/styles for genre similarity — styles are a
 * secondary signal here, folded in only once they resolve to a real id, never
 * compared as raw strings. The parent id is enough to make overlap
 * hierarchy-aware (a seed in a genre and a candidate in its child both carry
 * that parent) without a second round trip. `alias` is the `tracks` alias in
 * the surrounding query.
 */
export function trackGenreIdsSelectSql(alias = "t"): string {
  return `COALESCE((
    SELECT json_agg(DISTINCT jsonb_build_object('id', g.id, 'parent_id', g.parent_id))
    FROM (
      SELECT tg.genre_id
      FROM track_genres tg
      WHERE tg.track_id = ${alias}.track_id AND tg.friend_id = ${alias}.friend_id
      UNION
      SELECT k.genre_id
      FROM unnest(${effectiveAlbumValuesSql(alias, "styles")}) AS d(name)
      JOIN (
        SELECT normalized_name AS key, id AS genre_id FROM genres
        UNION
        SELECT alias_normalized, genre_id FROM genre_aliases
      ) k ON k.key = genre_normalize(d.name)
    ) linked
    JOIN genres g ON g.id = linked.genre_id
  ), '[]'::json) AS track_genre_ids`;
}

/**
 * Select-list expression giving a track row whether it has an audio_vibe
 * embedding, as `hasVectors`. `alias` is the table carrying `track_id` and
 * `friend_id` in the surrounding query — usually the `tracks` alias, but a
 * query built on an aggregate (e.g. spins) can point it at that instead.
 * Shared so every track list that feeds the client store agrees on the
 * field (#468) — a query that forgets it leaves `hasVectors` absent, which
 * the client treats as "unknown", not "false".
 */
export function hasVectorsSelectSql(alias = "t"): string {
  return `EXISTS (
    SELECT 1
    FROM track_embeddings te
    WHERE te.track_id = ${alias}.track_id
      AND te.friend_id = ${alias}.friend_id
      AND te.embedding_type = 'audio_vibe'
      AND te.embedding IS NOT NULL
  ) AS "hasVectors"`;
}

/**
 * Normalises free-text descriptors: the genre spelling fold, then de-duplicated
 * with blanks dropped. Descriptors are deliberately not checked against the
 * taxonomy; they hold the mood words that genres must not.
 */
export function normalizeDescriptors(values: string[]): string[] {
  return [...new Set(values.map(normalizeGenreName).filter(Boolean))];
}

export type ReleaseGenreCount = { name: string; track_count: number };

export class TrackGenreRepository {
  /**
   * Resolves genre ids or names to taxonomy ids. Names go through the shared
   * normalisation and then the canonical name or an alias. Nothing is ever
   * created here: an unknown name is reported, not added to the taxonomy.
   */
  async resolveGenreRefs(refs: string[]): Promise<ResolvedGenreRefs> {
    return (await this.resolveGenreRefsMany([refs]))[0];
  }

  /**
   * resolveGenreRefs for several lists at once, in one query however many
   * lists there are. Results are in list order and each list resolves as it
   * would alone.
   */
  async resolveGenreRefsMany(lists: string[][]): Promise<ResolvedGenreRefs[]> {
    const all = lists.flat();
    if (all.length === 0) return lists.map(() => ({ ids: [], unknown: [] }));
    const ids = all.filter((ref) => UUID_RE.test(ref)).map((ref) => ref.toLowerCase());
    const names = all.filter((ref) => !UUID_RE.test(ref)).map(normalizeGenreName);

    const { rows } = await dbQuery<{ ref: string; genre_id: string; is_alias: boolean }>(
      `
      SELECT g.id::text AS ref, g.id::text AS genre_id, false AS is_alias
      FROM genres g WHERE g.id::text = ANY($1::text[])
      UNION ALL
      SELECT g.normalized_name AS ref, g.id::text AS genre_id, false AS is_alias
      FROM genres g WHERE g.normalized_name = ANY($2::text[])
      UNION ALL
      SELECT a.alias_normalized AS ref, a.genre_id::text AS genre_id, true AS is_alias
      FROM genre_aliases a WHERE a.alias_normalized = ANY($2::text[])
      `,
      [ids, names],
    );
    // A canonical name wins over an alias spelled the same way: the seed has
    // `Bossanova` as both a Discogs style and an alias of `Bossa Nova`.
    const byRef = new Map<string, string>();
    for (const row of [...rows].sort((a, b) => Number(b.is_alias) - Number(a.is_alias))) {
      byRef.set(row.ref, row.genre_id);
    }

    return lists.map((refs) => {
      const resolved: string[] = [];
      const unknown: string[] = [];
      for (const ref of refs) {
        const key = UUID_RE.test(ref) ? ref.toLowerCase() : normalizeGenreName(ref);
        const genreId = byRef.get(key);
        if (genreId === undefined) unknown.push(ref);
        else if (!resolved.includes(genreId)) resolved.push(genreId);
      }
      return { ids: resolved, unknown };
    });
  }

  /**
   * The genres linked to a release's other live tracks, most used first: what
   * the rest of the album has already been called, for enrichment to reuse.
   */
  async listReleaseGenreCounts(
    releaseId: string,
    friendId: number,
    excludeTrackId: string,
    limit = 5,
  ): Promise<ReleaseGenreCount[]> {
    const { rows } = await dbQuery<ReleaseGenreCount>(
      `
      SELECT g.name, COUNT(*)::integer AS track_count
      FROM track_genres tg
      JOIN tracks t ON t.track_id = tg.track_id AND t.friend_id = tg.friend_id
      JOIN genres g ON g.id = tg.genre_id
      WHERE t.release_id = $1 AND t.friend_id = $2 AND t.track_id <> $3
        AND t.deleted_at IS NULL
      GROUP BY g.name
      ORDER BY track_count DESC, g.name ASC
      LIMIT $4
      `,
      [releaseId, friendId, excludeTrackId, limit],
    );
    return rows;
  }

  /**
   * Makes a track's genre links exactly `genreIds`. Links already present keep
   * their original `source` and `created_at`, so re-saving a track does not
   * relabel a reconciled genre as manual.
   */
  async replaceTrackGenres(
    trackId: string,
    friendId: number,
    genreIds: string[],
    source: TrackGenreSource,
  ): Promise<void> {
    await withDbTransaction(async (client) => {
      await client.query(
        `DELETE FROM track_genres
         WHERE track_id = $1 AND friend_id = $2 AND NOT (genre_id = ANY($3::uuid[]))`,
        [trackId, friendId, genreIds],
      );
      if (genreIds.length === 0) return;
      await client.query(
        `INSERT INTO track_genres (track_id, friend_id, genre_id, source)
         SELECT $1, $2, genre_id, $4 FROM unnest($3::uuid[]) AS genre_id
         ON CONFLICT DO NOTHING`,
        [trackId, friendId, genreIds, source],
      );
    });
  }
}

export const trackGenreRepository = new TrackGenreRepository();
