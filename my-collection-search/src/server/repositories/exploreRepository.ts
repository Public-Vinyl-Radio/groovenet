import { effectiveAlbumValuesSql } from "@/lib/genres/albumTaxonomySql";
import { dbQuery } from "@/lib/serverDb";
import { albumGenreFilterClause, albumYearSql, type GenreFilter } from "@/lib/trackFilterSpec";
import type { ExploreCandidate } from "@/lib/explore/scoring";
import { isLinkingRole, type TasteAlbum } from "@/lib/explore/taste";

/**
 * Explore (#1438): the taste query over one library, the cached result per
 * profile and topic (`explore_results`), and the passes per linked artist or
 * label in a topic (from `exploration_events`, #1437).
 */

/** A build as stored: the pool, the taste it used, its requests and what it left. */
export type ExploreResultRow = {
  profile_id: string;
  topic: string;
  genre_id: string | null;
  styles: string[];
  candidates: ExploreCandidate[];
  taste: Record<string, unknown>;
  build: Record<string, unknown>;
  built_at: Date;
};

type RawTasteRow = {
  release_id: string;
  ownership: TasteAlbum["ownership"];
  in_genre: boolean;
  album_rating: number | null;
  track_rating: number | null;
  plays: number;
  promoted: boolean;
  master_id: string | null;
  artists: { id: string | number; name: string }[];
  label: string | null;
  year: number | null;
  country: string | null;
  styles: string[] | null;
  credits: { id: string | number; name: string; role: string; role_class: string }[];
};

/** "Nigerphone, EMI" is two labels; a label name never carries ", ". */
export const splitLabels = (label: string | null): string[] =>
  (label ?? "")
    .split(/,\s+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^not on label\b/i.test(l));

export function toTasteAlbum(row: RawTasteRow): TasteAlbum {
  return {
    release_id: row.release_id,
    ownership: row.ownership,
    in_genre: row.in_genre,
    album_rating: row.album_rating === null ? null : Number(row.album_rating),
    track_rating: row.track_rating === null ? null : Number(row.track_rating),
    plays: Number(row.plays),
    promoted: row.promoted,
    master_id: row.master_id === null ? null : Number(row.master_id),
    artists: row.artists.map((a) => ({ id: Number(a.id), name: a.name })),
    labels: splitLabels(row.label),
    year: row.year,
    country: row.country?.trim() || null,
    styles: row.styles ?? [],
    credits: row.credits
      .filter((c) => isLinkingRole(c.role_class, c.role))
      .map((c) => ({ id: Number(c.id), name: c.name, role: c.role })),
  };
}

export class ExploreRepository {
  /**
   * Every album of one library with what taste needs: in this genre or not,
   * ratings (the album's, and this profile's mean track rating), plays of
   * its tracks (every medium: vinyl and digital spins), a promotion (#1387),
   * its master, primary Discogs artists, labels, year, country, styles, and
   * for albums in the genre its credited people.
   */
  async tasteAlbums(
    friendId: number,
    filter: GenreFilter,
    profileId: string,
  ): Promise<TasteAlbum[]> {
    const params: unknown[] = [friendId, profileId];
    const bind = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    const { rows } = await dbQuery<RawTasteRow>(
      `WITH lib AS (
         SELECT a.id, a.release_id, a.friend_id, a.ownership, a.album_rating, a.label, a.country,
                ${albumYearSql("a")} AS year,
                ${effectiveAlbumValuesSql("a", "styles")} AS styles,
                ${albumGenreFilterClause(filter, bind, "a")} AS in_genre
           FROM albums a
          WHERE a.friend_id = $1
       )
       SELECT lib.release_id, lib.ownership, lib.in_genre, lib.album_rating, lib.label,
              lib.year, lib.country, lib.styles, f.master_id,
              (SELECT avg(r.rating)::float8
                 FROM track_ratings r
                 JOIN tracks t ON t.track_id = r.track_id AND t.friend_id = r.friend_id
                WHERE t.release_id = lib.release_id AND t.friend_id = lib.friend_id
                  AND r.user_id = $2::uuid) AS track_rating,
              (SELECT count(*)::int FROM track_spin_events e
                WHERE e.release_id = lib.release_id AND e.friend_id = lib.friend_id) AS plays,
              EXISTS (SELECT 1 FROM album_promotions p
                       WHERE p.friend_id = lib.friend_id AND p.owned_release_id = lib.release_id
                         AND p.status = 'promoted') AS promoted,
              COALESCE((SELECT jsonb_agg(DISTINCT jsonb_build_object('id', ar.discogs_artist_id, 'name', ar.name))
                          FROM album_artists aa JOIN artists ar ON ar.id = aa.artist_id
                         WHERE aa.album_id = lib.id AND aa.role = 'primary'
                           AND ar.discogs_artist_id IS NOT NULL AND NOT ar.is_placeholder), '[]'::jsonb) AS artists,
              CASE WHEN lib.in_genre THEN
                COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.discogs_artist_id, 'name', c.name,
                                                              'role', c.role, 'role_class', c.role_class)
                                           ORDER BY c.ordinal)
                            FROM album_credits c
                           WHERE c.album_id = lib.id AND c.discogs_artist_id IS NOT NULL
                             AND c.role_class IN ('instrument', 'vocal', 'production')), '[]'::jsonb)
              ELSE '[]'::jsonb END AS credits
         FROM lib
         LEFT JOIN album_release_facts f ON f.album_id = lib.id`,
      params,
    );
    return rows.map(toTasteAlbum);
  }

  async getResult(profileId: string, topic: string): Promise<ExploreResultRow | null> {
    const { rows } = await dbQuery<ExploreResultRow>(
      `SELECT profile_id, topic, genre_id, styles, candidates, taste, build, built_at
         FROM explore_results
        WHERE profile_id = $1::uuid AND topic_key = lower(btrim($2))`,
      [profileId, topic],
    );
    return rows[0] ?? null;
  }

  /** Save (or replace) one profile's result for a topic. */
  async saveResult(row: Omit<ExploreResultRow, "built_at"> & { built_at?: Date }): Promise<void> {
    await dbQuery(
      `INSERT INTO explore_results (profile_id, topic, genre_id, styles, candidates, taste, build, built_at)
       VALUES ($1::uuid, $2, $3::uuid, $4::text[], $5::jsonb, $6::jsonb, $7::jsonb, COALESCE($8::timestamptz, now()))
       ON CONFLICT (profile_id, topic_key) DO UPDATE SET
         topic = EXCLUDED.topic, genre_id = EXCLUDED.genre_id, styles = EXCLUDED.styles,
         candidates = EXCLUDED.candidates, taste = EXCLUDED.taste, build = EXCLUDED.build,
         built_at = EXCLUDED.built_at`,
      [
        row.profile_id,
        row.topic,
        row.genre_id,
        row.styles,
        JSON.stringify(row.candidates),
        JSON.stringify(row.taste),
        JSON.stringify(row.build),
        row.built_at ?? null,
      ],
    );
  }

  /**
   * Passes in one topic (passed, not interested, unwanted), counted per
   * linked artist and label, as `artist:id` / `label:id`. Ranking lowers that
   * link's affinity for each.
   */
  async linkPasses(profileId: string, topic: string): Promise<Map<string, number>> {
    const { rows } = await dbQuery<{ key: string; n: number }>(
      `SELECT key, count(*)::int AS n FROM (
         SELECT 'artist:' || discogs_artist_id AS key FROM exploration_events
          WHERE profile_id = $1::uuid AND topic_key = lower(btrim($2))
            AND kind IN ('passed', 'not_interested', 'unwanted') AND discogs_artist_id IS NOT NULL
         UNION ALL
         SELECT 'label:' || discogs_label_id FROM exploration_events
          WHERE profile_id = $1::uuid AND topic_key = lower(btrim($2))
            AND kind IN ('passed', 'not_interested', 'unwanted') AND discogs_label_id IS NOT NULL
       ) passes GROUP BY key`,
      [profileId, topic],
    );
    return new Map(rows.map((r) => [r.key, Number(r.n)]));
  }
}

export const exploreRepository = new ExploreRepository();
