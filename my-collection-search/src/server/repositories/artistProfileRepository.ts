import { dbQuery } from "@/lib/serverDb";
import type { DiscogsArtistPayload } from "@/lib/discogs/artistProfile";

export type ArtistProfileRow = {
  bio: string | null;
  bio_source: "discogs" | "manual" | null;
  discogs_payload: DiscogsArtistPayload | null;
  fetched_at: Date | null;
};
export type ArtistProfileCandidate = {
  id: number;
  name: string;
  discogs_artist_id: string;
  is_placeholder: boolean;
};
export class ArtistProfileRepository {
  async get(id: number): Promise<ArtistProfileRow | null> {
    const { rows } = await dbQuery<ArtistProfileRow>(
      "SELECT * FROM artist_profiles WHERE artist_id = $1",
      [id],
    );
    return rows[0] ?? null;
  }
  async candidates(friendId?: number, limit?: number): Promise<ArtistProfileCandidate[]> {
    const { rows } = await dbQuery<ArtistProfileCandidate>(
      `
      SELECT ar.id, ar.name, ar.discogs_artist_id, ar.is_placeholder FROM artists ar
      LEFT JOIN artist_profiles p ON p.artist_id = ar.id
      WHERE ar.merged_into IS NULL AND NOT ar.is_placeholder
        AND lower(trim(ar.name)) NOT IN ('various', 'unknown artist')
        AND ar.discogs_artist_id IS NOT NULL AND p.fetched_at IS NULL
        AND ($1::integer IS NULL OR EXISTS (
          SELECT 1 FROM album_artists aa JOIN albums a ON a.id = aa.album_id
          WHERE aa.artist_id = ar.id AND a.friend_id = $1
        ) OR EXISTS (
          SELECT 1 FROM track_artists ta JOIN tracks t ON t.track_id = ta.track_id AND t.friend_id = ta.friend_id
          WHERE ta.artist_id = ar.id AND t.friend_id = $1 AND t.deleted_at IS NULL
        )) ORDER BY ar.id LIMIT $2`,
      [friendId ?? null, limit ?? null],
    );
    return rows;
  }
  /** The Discogs image gets its own slot, so a manual upload never loses it (#1333). */
  async saveFetched(
    id: number,
    payload: DiscogsArtistPayload | null,
    bio: string | null,
    image: string | null,
  ): Promise<void> {
    await dbQuery(
      `WITH img AS (
        INSERT INTO artist_images (artist_id, source, url)
        SELECT $1, 'discogs', $4 WHERE $4::text IS NOT NULL
        ON CONFLICT (artist_id, source) DO UPDATE SET url = EXCLUDED.url, stored_at = now()
      )
      INSERT INTO artist_profiles (artist_id, discogs_payload, bio, bio_source, fetched_at, fetch_status)
      VALUES ($1, $2, $3, 'discogs', now(), $5)
      ON CONFLICT (artist_id) DO UPDATE SET discogs_payload = EXCLUDED.discogs_payload,
        fetched_at = EXCLUDED.fetched_at, fetch_status = EXCLUDED.fetch_status,
        bio = CASE WHEN artist_profiles.bio_source = 'manual' THEN artist_profiles.bio ELSE EXCLUDED.bio END,
        bio_source = CASE WHEN artist_profiles.bio_source = 'manual' THEN 'manual' ELSE 'discogs' END`,
      [id, payload, bio, image, payload ? "found" : "not_found"],
    );
  }
  async saveBio(id: number, bio: string): Promise<void> {
    await dbQuery(
      `INSERT INTO artist_profiles (artist_id, bio, bio_source) VALUES ($1, $2, 'manual')
      ON CONFLICT (artist_id) DO UPDATE SET bio = EXCLUDED.bio, bio_source = 'manual'`,
      [id, bio],
    );
  }
  /** An upload is a choice: it becomes the shown image until another is picked. */
  async saveImage(id: number, url: string): Promise<void> {
    await dbQuery(
      `WITH img AS (
        INSERT INTO artist_images (artist_id, source, url) VALUES ($1, 'manual', $2)
        ON CONFLICT (artist_id, source) DO UPDATE SET url = EXCLUDED.url, stored_at = now()
      )
      INSERT INTO artist_profiles (artist_id, image_choice) VALUES ($1, 'manual')
      ON CONFLICT (artist_id) DO UPDATE SET image_choice = 'manual'`,
      [id, url],
    );
  }
}
export const artistProfileRepository = new ArtistProfileRepository();
