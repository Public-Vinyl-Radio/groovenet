/**
 * An artist's Bandcamp discography (#1430, epic #584): the last read of one
 * Bandcamp `/music` page, keyed by its address (`artist_bandcamp_discography`).
 * A failed read keeps the last good list.
 */
import type { BandcampRelease } from "@groovenet/contracts";
import { dbQuery } from "@/lib/serverDb";

export type ArtistBandcampRow = {
  bandcamp_url: string;
  releases: BandcampRelease[];
  /** Null until a read has succeeded. */
  checked_at: Date | null;
  failed_at: Date | null;
  last_error: string | null;
};

export class ArtistBandcampRepository {
  async get(bandcampUrl: string): Promise<ArtistBandcampRow | null> {
    const { rows } = await dbQuery<ArtistBandcampRow>(
      `SELECT bandcamp_url, releases, checked_at, failed_at, last_error
         FROM artist_bandcamp_discography WHERE bandcamp_url = $1`,
      [bandcampUrl],
    );
    return rows[0] ?? null;
  }

  /** A successful read: replaces the list and clears the last failure. */
  async saveReleases(bandcampUrl: string, releases: BandcampRelease[]): Promise<void> {
    await dbQuery(
      `INSERT INTO artist_bandcamp_discography (bandcamp_url, releases, checked_at)
       VALUES ($1, $2::jsonb, now())
       ON CONFLICT (bandcamp_url) DO UPDATE SET
         releases = EXCLUDED.releases, checked_at = now(), failed_at = NULL, last_error = NULL`,
      [bandcampUrl, JSON.stringify(releases)],
    );
  }

  /** A failed read: remembered, with the last good list (if any) left alone. */
  async markFailed(bandcampUrl: string, error: string): Promise<void> {
    await dbQuery(
      `INSERT INTO artist_bandcamp_discography (bandcamp_url, failed_at, last_error)
       VALUES ($1, now(), $2)
       ON CONFLICT (bandcamp_url) DO UPDATE SET failed_at = now(), last_error = EXCLUDED.last_error`,
      [bandcampUrl, error],
    );
  }

  /**
   * Albums in one library credited (as primary) to a Discogs artist, with
   * their ownership: what a Bandcamp release's title is matched against.
   */
  async libraryAlbums(
    friendId: number,
    discogsArtistId: number,
  ): Promise<{ release_id: string; title: string; ownership: "owned" | "wanted" | "passed" }[]> {
    const { rows } = await dbQuery<{
      release_id: string;
      title: string;
      ownership: "owned" | "wanted" | "passed";
    }>(
      `SELECT DISTINCT a.release_id, a.title, a.ownership
         FROM artists ar
         JOIN album_artists aa ON aa.artist_id = ar.id AND aa.role = 'primary'
         JOIN albums a ON a.id = aa.album_id AND a.friend_id = $1
        WHERE ar.discogs_artist_id = $2`,
      [friendId, discogsArtistId],
    );
    return rows;
  }
}

export const artistBandcampRepository = new ArtistBandcampRepository();
