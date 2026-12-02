import { dbQuery, withDbTransaction } from "@/lib/serverDb";
import type { ArtistImageChoice, ArtistImageSource } from "@groovenet/contracts";
import type { CommonsImage, ExternalIdInput, WikipediaSummary } from "@/lib/openData/matching";
import type { ArtistContextStatus } from "@/server/services/artistContextService";

/** Re-match an artist this long after its last open-data fetch. */
export const OPEN_DATA_REFETCH_DAYS = 180;

export type ArtistContextCandidate = {
  id: number;
  name: string;
  discogs_artist_id: string | null;
  is_placeholder: boolean;
  urls: unknown;
};
export type ArtistImageRow = {
  source: ArtistImageSource;
  url: string;
  author: string | null;
  license: string | null;
  license_url: string | null;
  file_page_url: string | null;
};
export type ArtistWikiRow = WikipediaSummary & { hidden: boolean; fetched_at: Date | null };
export type ArtistExternalIdRow = ExternalIdInput;
export type ArtistOpenDataRow = {
  images: ArtistImageRow[];
  image_choice: ArtistImageChoice | null;
  wikipedia: ArtistWikiRow | null;
  external_ids: ArtistExternalIdRow[];
};
export type ArtistContextSave = {
  status: ArtistContextStatus;
  ids: ExternalIdInput[];
  summary: WikipediaSummary | null;
  /** A stored Commons image and its attribution, or null to drop the old one. */
  image: (Omit<CommonsImage, "download_url"> & { url: string }) | null;
};

export class ArtistOpenDataRepository {
  async isEnabled(): Promise<boolean> {
    const { rows } = await dbQuery<{ enabled: boolean }>(
      "SELECT enabled FROM open_data_settings WHERE id = 1",
    );
    return rows[0]?.enabled === true;
  }
  async setEnabled(enabled: boolean): Promise<boolean> {
    const { rows } = await dbQuery<{ enabled: boolean }>(
      `INSERT INTO open_data_settings (id, enabled, updated_at) VALUES (1, $1, current_timestamp)
      ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = current_timestamp
      RETURNING enabled`,
      [enabled],
    );
    return rows[0].enabled;
  }
  /**
   * Never matched, or matched longer ago than the re-fetch interval; placeholders
   * never. With `artistId`, just that artist, fresh or not.
   */
  async candidates(
    friendId?: number,
    limit?: number,
    refetchDays = OPEN_DATA_REFETCH_DAYS,
    artistId?: number,
  ): Promise<ArtistContextCandidate[]> {
    const { rows } = await dbQuery<ArtistContextCandidate>(
      `
      SELECT ar.id, ar.name, ar.discogs_artist_id, ar.is_placeholder, p.discogs_payload->'urls' AS urls
      FROM artists ar LEFT JOIN artist_profiles p ON p.artist_id = ar.id
      WHERE ar.merged_into IS NULL AND NOT ar.is_placeholder
        AND lower(trim(ar.name)) NOT IN ('various', 'unknown artist')
        AND ($4::integer IS NULL OR ar.id = $4)
        AND ($4::integer IS NOT NULL OR p.open_data_fetched_at IS NULL
          OR p.open_data_fetched_at < now() - make_interval(days => $3))
        AND ($1::integer IS NULL OR EXISTS (
          SELECT 1 FROM album_artists aa JOIN albums a ON a.id = aa.album_id
          WHERE aa.artist_id = ar.id AND a.friend_id = $1
        ) OR EXISTS (
          SELECT 1 FROM track_artists ta JOIN tracks t ON t.track_id = ta.track_id AND t.friend_id = ta.friend_id
          WHERE ta.artist_id = ar.id AND t.friend_id = $1 AND t.deleted_at IS NULL
        ))
      ORDER BY p.open_data_fetched_at NULLS FIRST, ar.id LIMIT $2`,
      [friendId ?? null, limit ?? null, refetchDays, artistId ?? null],
    );
    return rows;
  }
  /** Whether the artist was matched within the re-fetch interval (a concurrent run, a rerun). */
  async isFresh(id: number, refetchDays = OPEN_DATA_REFETCH_DAYS): Promise<boolean> {
    const { rows } = await dbQuery<{ fresh: boolean }>(
      `SELECT open_data_fetched_at >= now() - make_interval(days => $2) AS fresh
      FROM artist_profiles WHERE artist_id = $1`,
      [id, refetchDays],
    );
    return rows[0]?.fresh === true;
  }
  /**
   * One transaction per artist. IDs are replaced (none are manual); a hidden
   * summary stays hidden and is kept even when the article is gone; the Commons
   * image is replaced or removed, leaving the Discogs and manual images alone.
   */
  async save(id: number, result: ArtistContextSave): Promise<void> {
    await withDbTransaction(async (client) => {
      await client.query("DELETE FROM artist_external_ids WHERE artist_id = $1", [id]);
      for (const ext of result.ids) {
        await client.query(
          `INSERT INTO artist_external_ids
            (artist_id, source, external_id, url, match_method, confidence, confident)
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
          `INSERT INTO artist_wiki_summaries
            (artist_id, lang, title, description, extract, article_url, revision_id, license, license_url, fetched_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
          ON CONFLICT (artist_id) DO UPDATE SET lang = EXCLUDED.lang, title = EXCLUDED.title,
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
          "DELETE FROM artist_wiki_summaries WHERE artist_id = $1 AND NOT hidden",
          [id],
        );
      }
      const img = result.image;
      if (img) {
        await client.query(
          `INSERT INTO artist_images
            (artist_id, source, url, source_url, file_page_url, author, license, license_url, stored_at)
          VALUES ($1, 'commons', $2, $3, $4, $5, $6, $7, now())
          ON CONFLICT (artist_id, source) DO UPDATE SET url = EXCLUDED.url,
            source_url = EXCLUDED.source_url, file_page_url = EXCLUDED.file_page_url,
            author = EXCLUDED.author, license = EXCLUDED.license,
            license_url = EXCLUDED.license_url, stored_at = now()`,
          [
            id,
            img.url,
            img.source_url,
            img.file_page_url,
            img.author,
            img.license,
            img.license_url,
          ],
        );
      } else {
        await client.query(
          "DELETE FROM artist_images WHERE artist_id = $1 AND source = 'commons'",
          [id],
        );
      }
      await client.query(
        `INSERT INTO artist_profiles (artist_id, open_data_fetched_at, open_data_status)
        VALUES ($1, now(), $2)
        ON CONFLICT (artist_id) DO UPDATE SET open_data_fetched_at = now(),
          open_data_status = EXCLUDED.open_data_status`,
        [id, result.status],
      );
    });
  }
  async get(id: number): Promise<ArtistOpenDataRow> {
    const [images, choice, wiki, ids] = await Promise.all([
      dbQuery<ArtistImageRow>(
        `SELECT source, url, author, license, license_url, file_page_url FROM artist_images
        WHERE artist_id = $1 ORDER BY array_position(ARRAY['manual', 'discogs', 'commons'], source)`,
        [id],
      ),
      dbQuery<{ image_choice: ArtistImageChoice | null }>(
        "SELECT image_choice FROM artist_profiles WHERE artist_id = $1",
        [id],
      ),
      dbQuery<ArtistWikiRow & { revision_id: string | number }>(
        `SELECT lang, title, description, extract, article_url, revision_id, license, license_url,
          hidden, fetched_at FROM artist_wiki_summaries WHERE artist_id = $1`,
        [id],
      ),
      dbQuery<ArtistExternalIdRow>(
        `SELECT source, external_id, url, match_method, confidence, confident
        FROM artist_external_ids WHERE artist_id = $1
        ORDER BY array_position(ARRAY['wikipedia', 'wikidata', 'musicbrainz'], source)`,
        [id],
      ),
    ]);
    const w = wiki.rows[0];
    return {
      images: images.rows,
      image_choice: choice.rows[0]?.image_choice ?? null,
      wikipedia: w ? { ...w, revision_id: Number(w.revision_id) } : null,
      external_ids: ids.rows.map((row) => ({ ...row, confidence: Number(row.confidence) })),
    };
  }
  async setImageChoice(id: number, choice: ArtistImageChoice | null): Promise<void> {
    await dbQuery(
      `INSERT INTO artist_profiles (artist_id, image_choice) VALUES ($1, $2)
      ON CONFLICT (artist_id) DO UPDATE SET image_choice = EXCLUDED.image_choice`,
      [id, choice],
    );
  }
  /** False when there is no summary to hide or show. */
  async setWikipediaHidden(id: number, hidden: boolean): Promise<boolean> {
    const { rowCount } = await dbQuery(
      "UPDATE artist_wiki_summaries SET hidden = $2 WHERE artist_id = $1",
      [id, hidden],
    );
    return (rowCount ?? 0) > 0;
  }
}
export const artistOpenDataRepository = new ArtistOpenDataRepository();
