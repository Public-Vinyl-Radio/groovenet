import { dbQuery, withDbTransaction } from "@/lib/serverDb";
import type { AlbumContextStatus, AlbumExternalId } from "@groovenet/contracts";
import type { WikipediaSummary } from "@/lib/openData/matching";
import { OPEN_DATA_REFETCH_DAYS } from "./artistOpenDataRepository";

/**
 * Album context from open sources (#1371). One row per album work in
 * `album_open_data`, keyed by the Discogs master (else the Discogs release), so
 * every pressing in every library reads the same match.
 */
export type AlbumContextKey = { kind: "master" | "release"; id: number };
export type AlbumContextCandidate = {
  key: AlbumContextKey;
  title: string;
  master_id: number | null;
  artist_wikidata: string[];
};
export type AlbumWikiRow = WikipediaSummary & { hidden: boolean; fetched_at: Date | null };
export type AlbumOpenDataRow = {
  key: AlbumContextKey | null;
  status: AlbumContextStatus | null;
  fetched_at: Date | null;
  wikipedia: AlbumWikiRow | null;
  external_ids: AlbumExternalId[];
  bandcamp_sources: { name: string; slug: string; urls: unknown }[];
};
export type AlbumContextSave = {
  status: AlbumContextStatus;
  ids: AlbumExternalId[];
  summary: WikipediaSummary | null;
};
export type AlbumCandidateScope = {
  friendId?: number;
  limit?: number;
  /** One album by release ID in `friendId`, fresh or not. */
  releaseId?: string;
  refetchDays?: number;
};

/**
 * Every album in scope with its context key: the Discogs master from the parsed
 * release facts, else the numeric Discogs release ID. Albums never parsed (no
 * facts, so the master is unknown) and non-Discogs albums have no key. Grouped
 * by key, so two copies of one album, or the same album in two libraries, are
 * matched once. `artist_wikidata` gathers the album artists' confident items.
 */
const KEYED_SQL = `
  WITH scoped AS (
    SELECT a.id, a.title, f.master_id,
      CASE WHEN f.master_id IS NOT NULL THEN 'master' ELSE 'release' END AS key_kind,
      CASE WHEN f.master_id IS NOT NULL THEN f.master_id ELSE a.release_id::bigint END AS key_id
    FROM albums a JOIN album_release_facts f ON f.album_id = a.id
    WHERE (f.master_id IS NOT NULL OR a.release_id ~ '^[1-9][0-9]{0,17}$')
      AND ($1::integer IS NULL OR a.friend_id = $1)
      AND ($2::text IS NULL OR a.release_id = $2)
  )
  SELECT s.key_kind, s.key_id,
    (array_agg(s.master_id ORDER BY s.id))[1] AS master_id,
    (array_agg(s.title ORDER BY s.id))[1] AS title,
    COALESCE(array_agg(DISTINCT x.external_id) FILTER (WHERE x.external_id IS NOT NULL), '{}')
      AS artist_wikidata
  FROM scoped s
  LEFT JOIN album_artists aa ON aa.album_id = s.id
  LEFT JOIN artists ar ON ar.id = aa.artist_id AND NOT ar.is_placeholder
  LEFT JOIN artist_external_ids x
    ON x.artist_id = ar.id AND x.source = 'wikidata' AND x.confident
  GROUP BY s.key_kind, s.key_id`;

const KEY_JOIN = `LEFT JOIN album_open_data o ON
  (k.key_kind = 'master' AND o.discogs_master_id = k.key_id)
  OR (k.key_kind = 'release' AND o.discogs_release_id = k.key_id)`;

type KeyedRow = {
  key_kind: "master" | "release";
  key_id: string | number;
  master_id: string | number | null;
  title: string;
  artist_wikidata: string[];
};

const keyColumn = (key: AlbumContextKey) =>
  key.kind === "master" ? "discogs_master_id" : "discogs_release_id";

export class AlbumOpenDataRepository {
  /**
   * Album works to match: some album artist has a confident Wikidata item, and
   * the work was never matched or was matched longer ago than the re-fetch
   * interval. With `releaseId`, that album's work, fresh or not.
   */
  async candidates(scope: AlbumCandidateScope = {}): Promise<AlbumContextCandidate[]> {
    const { rows } = await dbQuery<KeyedRow>(
      `WITH k AS (${KEYED_SQL})
      SELECT k.* FROM k ${KEY_JOIN}
      WHERE cardinality(k.artist_wikidata) > 0
        AND ($2::text IS NOT NULL OR o.fetched_at IS NULL
          OR o.fetched_at < now() - make_interval(days => $3))
      ORDER BY o.fetched_at NULLS FIRST, k.key_kind, k.key_id
      LIMIT $4`,
      [
        scope.friendId ?? null,
        scope.releaseId ?? null,
        scope.refetchDays ?? OPEN_DATA_REFETCH_DAYS,
        scope.limit ?? null,
      ],
    );
    return rows.map((row) => ({
      key: { kind: row.key_kind, id: Number(row.key_id) },
      title: row.title,
      master_id: row.master_id === null ? null : Number(row.master_id),
      artist_wikidata: row.artist_wikidata,
    }));
  }
  /** Album works in scope that wait for their artists: no confident Wikidata item yet. */
  async countWithoutArtist(scope: Pick<AlbumCandidateScope, "friendId" | "releaseId"> = {}) {
    const { rows } = await dbQuery<{ n: string | number }>(
      `WITH k AS (${KEYED_SQL}) SELECT count(*) AS n FROM k WHERE cardinality(k.artist_wikidata) = 0`,
      [scope.friendId ?? null, scope.releaseId ?? null],
    );
    return Number(rows[0]?.n ?? 0);
  }
  /** Whether the work was matched within the re-fetch interval (a concurrent run, a rerun). */
  async isFresh(key: AlbumContextKey, refetchDays = OPEN_DATA_REFETCH_DAYS): Promise<boolean> {
    const { rows } = await dbQuery<{ fresh: boolean }>(
      `SELECT fetched_at >= now() - make_interval(days => $2) AS fresh
      FROM album_open_data WHERE ${keyColumn(key)} = $1`,
      [key.id, refetchDays],
    );
    return rows[0]?.fresh === true;
  }
  /**
   * One transaction per work. IDs are replaced (none are manual); a hidden
   * summary stays hidden, and is kept even when the article is gone.
   */
  async save(key: AlbumContextKey, result: AlbumContextSave): Promise<void> {
    await withDbTransaction(async (client) => {
      const column = keyColumn(key);
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO album_open_data (${column}, status, fetched_at) VALUES ($1, $2, now())
        ON CONFLICT (${column}) DO UPDATE SET status = EXCLUDED.status, fetched_at = now()
        RETURNING id`,
        [key.id, result.status],
      );
      const id = rows[0].id;
      await client.query("DELETE FROM album_external_ids WHERE album_open_data_id = $1", [id]);
      for (const ext of result.ids) {
        await client.query(
          `INSERT INTO album_external_ids
            (album_open_data_id, source, external_id, url, match_method, confidence, confident)
          VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            id,
            ext.source,
            ext.external_id,
            ext.url,
            ext.match_method,
            ext.confidence,
            ext.confident,
          ],
        );
      }
      const s = result.summary;
      if (s) {
        await client.query(
          `INSERT INTO album_wiki_summaries
            (album_open_data_id, lang, title, description, extract, article_url, revision_id, license, license_url, fetched_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
          ON CONFLICT (album_open_data_id) DO UPDATE SET lang = EXCLUDED.lang, title = EXCLUDED.title,
            description = EXCLUDED.description, extract = EXCLUDED.extract,
            article_url = EXCLUDED.article_url, revision_id = EXCLUDED.revision_id,
            license = EXCLUDED.license, license_url = EXCLUDED.license_url, fetched_at = now()`,
          [
            id,
            s.lang,
            s.title,
            s.description,
            s.extract,
            s.article_url,
            s.revision_id,
            s.license,
            s.license_url,
          ],
        );
      } else {
        await client.query(
          "DELETE FROM album_wiki_summaries WHERE album_open_data_id = $1 AND NOT hidden",
          [id],
        );
      }
    });
  }
  /** The context key of one library's album, or null when it has none; undefined when no such album. */
  async keyFor(releaseId: string, friendId: number): Promise<AlbumContextKey | null | undefined> {
    const { rows } = await dbQuery<{
      master_id: string | null;
      release_id: string;
      parsed: boolean;
    }>(
      `SELECT f.master_id, a.release_id, f.album_id IS NOT NULL AS parsed
      FROM albums a LEFT JOIN album_release_facts f ON f.album_id = a.id
      WHERE a.release_id = $1 AND a.friend_id = $2`,
      [releaseId, friendId],
    );
    const row = rows[0];
    if (!row) return undefined;
    if (row.master_id !== null) return { kind: "master", id: Number(row.master_id) };
    if (row.parsed && /^[1-9][0-9]{0,17}$/.test(row.release_id))
      return { kind: "release", id: Number(row.release_id) };
    return null;
  }
  /** Everything the album page and the CLI read, for one library's album. Null when no such album. */
  async get(releaseId: string, friendId: number): Promise<AlbumOpenDataRow | null> {
    const key = await this.keyFor(releaseId, friendId);
    if (key === undefined) return null;
    const bandcamp = dbQuery<{ name: string; slug: string; urls: unknown }>(
      `SELECT ar.name, ar.slug, p.discogs_payload->'urls' AS urls
      FROM albums a
      JOIN album_artists aa ON aa.album_id = a.id
      JOIN artists ar ON ar.id = aa.artist_id AND NOT ar.is_placeholder AND ar.merged_into IS NULL
      JOIN artist_profiles p ON p.artist_id = ar.id
      WHERE a.release_id = $1 AND a.friend_id = $2
      ORDER BY aa.position, ar.id`,
      [releaseId, friendId],
    );
    if (!key) {
      return {
        key: null,
        status: null,
        fetched_at: null,
        wikipedia: null,
        external_ids: [],
        bandcamp_sources: (await bandcamp).rows,
      };
    }
    const [open, sources] = await Promise.all([
      dbQuery<{ id: number; status: AlbumContextStatus; fetched_at: Date }>(
        `SELECT id, status, fetched_at FROM album_open_data WHERE ${keyColumn(key)} = $1`,
        [key.id],
      ),
      bandcamp,
    ]);
    const row = open.rows[0];
    if (!row) {
      return {
        key,
        status: null,
        fetched_at: null,
        wikipedia: null,
        external_ids: [],
        bandcamp_sources: sources.rows,
      };
    }
    const [wiki, ids] = await Promise.all([
      dbQuery<AlbumWikiRow & { revision_id: string | number }>(
        `SELECT lang, title, description, extract, article_url, revision_id, license, license_url,
          hidden, fetched_at FROM album_wiki_summaries WHERE album_open_data_id = $1`,
        [row.id],
      ),
      dbQuery<AlbumExternalId>(
        `SELECT source, external_id, url, match_method, confidence, confident
        FROM album_external_ids WHERE album_open_data_id = $1
        ORDER BY array_position(ARRAY['wikipedia', 'wikidata', 'musicbrainz'], source)`,
        [row.id],
      ),
    ]);
    const w = wiki.rows[0];
    return {
      key,
      status: row.status,
      fetched_at: row.fetched_at,
      wikipedia: w ? { ...w, revision_id: Number(w.revision_id) } : null,
      external_ids: ids.rows.map((id) => ({ ...id, confidence: Number(id.confidence) })),
      bandcamp_sources: sources.rows,
    };
  }
  /** False when the work has no summary to hide or show. */
  async setWikipediaHidden(key: AlbumContextKey, hidden: boolean): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `UPDATE album_wiki_summaries w SET hidden = $2
      FROM album_open_data o
      WHERE w.album_open_data_id = o.id AND o.${keyColumn(key)} = $1`,
      [key.id, hidden],
    );
    return (rowCount ?? 0) > 0;
  }
}
export const albumOpenDataRepository = new AlbumOpenDataRepository();
