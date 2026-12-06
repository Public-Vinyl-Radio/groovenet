import { ownedAlbumSql } from "@/lib/albumOwnershipSql";
import type { Friend } from "@groovenet/contracts";
import { dbQuery } from "@/lib/serverDb";

export class FriendRepository {
  async listFriends(): Promise<Friend[]> {
    const result = await dbQuery<Friend>("SELECT id, username FROM friends ORDER BY added_at DESC");
    return result.rows;
  }

  /** Every library with the albums it holds in Postgres, newest first like `listFriends`. */
  async listFriendsWithReleaseCounts(): Promise<
    Array<
      Friend & {
        release_count: number;
        has_albums: boolean;
        import_wantlist: boolean;
        track_market: boolean;
        bandcamp_lookup: boolean;
      }
    >
  > {
    const result = await dbQuery<
      Friend & {
        release_count: number;
        has_albums: boolean;
        import_wantlist: boolean;
        track_market: boolean;
        bandcamp_lookup: boolean;
      }
    >(
      `SELECT f.id, f.username, COUNT(a.release_id) FILTER (WHERE ${ownedAlbumSql("a")})::int AS release_count,
              COUNT(a.release_id) > 0 AS has_albums,
              COALESCE(s.import_wantlist, false) AS import_wantlist,
              COALESCE(s.track_market, false) AS track_market,
              COALESCE(s.bandcamp_lookup, false) AS bandcamp_lookup
       FROM friends f
       LEFT JOIN albums a ON a.friend_id = f.id
       LEFT JOIN library_settings s ON s.friend_id = f.id
       GROUP BY f.id, f.username, f.added_at, s.import_wantlist, s.track_market, s.bandcamp_lookup
       ORDER BY f.added_at DESC`,
    );
    return result.rows;
  }

  async findById(id: number): Promise<Friend | null> {
    const result = await dbQuery<Friend>("SELECT id, username FROM friends WHERE id = $1 LIMIT 1", [
      id,
    ]);
    return result.rows[0] ?? null;
  }

  async findIdByUsername(username: string): Promise<number | null> {
    const result = await dbQuery<{ id: number }>(
      "SELECT id FROM friends WHERE username = $1 LIMIT 1",
      [username],
    );
    return result.rows[0]?.id ?? null;
  }

  async ensureIdByUsername(username: string): Promise<number> {
    await this.insertFriendIfMissing(username);
    const id = await this.findIdByUsername(username);
    if (!id) {
      throw new Error(`Failed to resolve friend id for username '${username}'`);
    }
    return id;
  }

  async insertFriendsIfMissing(usernames: string[]): Promise<void> {
    if (usernames.length === 0) return;
    await dbQuery(
      `
      INSERT INTO friends (username)
      SELECT UNNEST($1::text[])
      ON CONFLICT (username) DO NOTHING
      `,
      [usernames],
    );
  }

  async listByUsernames(usernames: string[]): Promise<Friend[]> {
    if (usernames.length === 0) return [];
    const result = await dbQuery<Friend>(
      "SELECT id, username FROM friends WHERE username = ANY($1::text[])",
      [usernames],
    );
    return result.rows;
  }

  async insertFriendIfMissing(username: string): Promise<void> {
    await dbQuery("INSERT INTO friends (username) VALUES ($1) ON CONFLICT DO NOTHING", [username]);
  }

  async deleteTracksByUsername(username: string): Promise<void> {
    await dbQuery("DELETE FROM tracks WHERE username = $1", [username]);
  }

  async deleteFriendByUsername(username: string): Promise<void> {
    await dbQuery("DELETE FROM friends WHERE username = $1", [username]);
  }
}

export const friendRepository = new FriendRepository();
