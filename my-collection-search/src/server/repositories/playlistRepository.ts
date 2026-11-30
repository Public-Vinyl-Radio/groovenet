import { coverUrlSql } from "@/server/repositories/coverUrlSql";
import type { PoolClient } from "pg";
import type { LiveSetSummary, Playlist } from "@/types/track";
import { dbPool, dbQuery, withDbTransaction } from "@/lib/serverDb";
import type { PlaylistTrackInput } from "@/api-contract/schemas";

export type Queryable = Pick<PoolClient, "query">;

export type PlaylistTrackRow = {
  playlist_id: number;
  track_id: string;
  friend_id: number;
  position: number;
};

export type PlaylistSpinEntry = {
  track_id: string;
  friend_id: number;
  playlist_position: number;
  release_id: string | null;
  duration_seconds: number | null;
  track_position: string | null;
  title: string | null;
  artist: string | null;
  album: string | null;
};

export type PlaylistPerformance = {
  id: number;
  performed_at: Date | string;
};

export type PlaylistVisibility = "household" | "private";

/** The fields of a playlist row that say whose it is. */
export type PlaylistHeader = {
  id: number;
  name: string;
  owner_id: string;
  owner_name: string | null;
  visibility: PlaylistVisibility;
};

/**
 * A playlist the viewer may see (#1284): any household playlist, or one of
 * their own. Every query that reads or accepts a playlist id goes through
 * this, so a private playlist is "not found" to everyone but its owner.
 */
export function playlistVisibleSql(alias: string, viewerParam: string): string {
  return `(${alias}.visibility = 'household' OR ${alias}.owner_id = ${viewerParam})`;
}

const HEADER_SQL = `SELECT p.id, p.name, p.owner_id, u.name AS owner_name, p.visibility
  FROM playlists p
  LEFT JOIN users u ON u.id = p.owner_id
  WHERE p.id = $1 AND ${playlistVisibleSql("p", "$2")}`;

function normalizeStringArray(arr?: unknown): string[] | null {
  if (!arr) return null;
  if (Array.isArray(arr)) return arr.map(String);
  return null;
}

export class PlaylistRepository {
  async listPlaylistDurationsByPlaylistIds(playlistIds: number[]): Promise<Record<number, number>> {
    if (playlistIds.length === 0) return {};
    const result = await dbQuery<{ playlist_id: number; total_duration_seconds: string | number }>(
      `SELECT pt.playlist_id, COALESCE(SUM(t.duration_seconds), 0) AS total_duration_seconds
       FROM playlist_tracks pt
       LEFT JOIN tracks t ON t.track_id = pt.track_id AND t.friend_id = pt.friend_id
       WHERE pt.playlist_id = ANY($1)
       GROUP BY pt.playlist_id`,
      [playlistIds],
    );
    return Object.fromEntries(
      result.rows.map((row) => [row.playlist_id, Number(row.total_duration_seconds)]),
    );
  }
  async createLiveSetForPlaylist(playlistId: number): Promise<{ id: number }> {
    const result = await dbQuery<{ id: number }>(
      `INSERT INTO live_sets (playlist_id)
       VALUES ($1)
       ON CONFLICT (playlist_id) DO UPDATE SET updated_at = live_sets.updated_at
       RETURNING id`,
      [playlistId],
    );
    return result.rows[0];
  }

  async listLiveSetSummariesByPlaylistIds(
    playlistIds: number[],
  ): Promise<Record<number, LiveSetSummary>> {
    if (playlistIds.length === 0) return {};
    const result = await dbQuery<LiveSetSummary & { playlist_id: number }>(
      `SELECT
        s.playlist_id, s.id, s.title, s.status, s.cover_image_url,
        latest.performed_at AS last_performed_at,
        latest.venue_name, latest.location_city,
        COALESCE(collaborators.collaborators, '[]'::json) AS collaborators,
        media.flyer_url, media.recording_url, media.post_url, media.youtube_url
      FROM live_sets s
      LEFT JOIN LATERAL (
        SELECT performed_at, venue_name, location_city
        FROM live_set_performances
        WHERE live_set_id = s.id
        ORDER BY performed_at DESC
        LIMIT 1
      ) latest ON true
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object('friend_id', c.friend_id, 'username', f.username, 'role', c.role) ORDER BY f.username) AS collaborators
        FROM live_set_collaborators c
        JOIN friends f ON f.id = c.friend_id
        WHERE c.live_set_id = s.id
      ) collaborators ON true
      LEFT JOIN LATERAL (
        SELECT
          (array_agg(url ORDER BY position, id) FILTER (WHERE media_type = 'flyer'))[1] AS flyer_url,
          (array_agg(url ORDER BY position, id) FILTER (WHERE media_type = 'audio'))[1] AS recording_url,
          (array_agg(url ORDER BY position, id) FILTER (WHERE media_type = 'link'))[1] AS post_url,
          (array_agg(url ORDER BY position, id) FILTER (WHERE media_type = 'youtube'))[1] AS youtube_url
        FROM live_set_media
        WHERE live_set_id = s.id
      ) media ON true
      WHERE s.playlist_id = ANY($1)`,
      [playlistIds],
    );
    return Object.fromEntries(result.rows.map(({ playlist_id, ...set }) => [playlist_id, set]));
  }

  /** Album art of each playlist's first four tracks (that have art), in position order. */
  async listCoverUrlsByPlaylistIds(playlistIds: number[]): Promise<Record<number, string[]>> {
    if (playlistIds.length === 0) return {};
    const result = await dbQuery<{ playlist_id: number; cover_urls: string[] }>(
      `SELECT playlist_id, array_agg(cover_url ORDER BY position) AS cover_urls
       FROM (
         SELECT pt.playlist_id, pt.position, ${coverUrlSql("t")} AS cover_url,
                row_number() OVER (PARTITION BY pt.playlist_id ORDER BY pt.position) AS rn
         FROM playlist_tracks pt
         JOIN tracks t ON t.track_id = pt.track_id AND t.friend_id = pt.friend_id
         WHERE pt.playlist_id = ANY($1) AND COALESCE(${coverUrlSql("t")}, '') <> ''
       ) ranked
       WHERE rn <= 4
       GROUP BY playlist_id`,
      [playlistIds],
    );
    return Object.fromEntries(result.rows.map((row) => [row.playlist_id, row.cover_urls]));
  }

  async getDefaultFriendId(): Promise<number> {
    const result = await dbQuery("SELECT id FROM friends ORDER BY id LIMIT 1");
    if (result.rows.length === 0) {
      throw new Error("No friends found");
    }
    return result.rows[0].id;
  }

  async findFriendIdByUsername(username: string): Promise<number | null> {
    const result = await dbQuery("SELECT id FROM friends WHERE username = $1", [username]);
    return result.rows[0]?.id ?? null;
  }

  async findAnyFriendIdForTrack(trackId: string): Promise<number | null> {
    const result = await dbQuery("SELECT friend_id FROM tracks WHERE track_id = $1 LIMIT 1", [
      trackId,
    ]);
    return result.rows[0]?.friend_id ?? null;
  }

  async findFriendUsernameById(friendId: number): Promise<string | null> {
    const result = await dbQuery("SELECT username FROM friends WHERE id = $1", [friendId]);
    return result.rows[0]?.username ?? null;
  }

  /** Every playlist the viewer may see, newest first, with its owner's name. */
  async listPlaylists(viewerId: string): Promise<Playlist[]> {
    const res = await dbQuery(
      `SELECT p.*, u.name AS owner_name
       FROM playlists p
       LEFT JOIN users u ON u.id = p.owner_id
       WHERE ${playlistVisibleSql("p", "$1")}
       ORDER BY p.created_at DESC`,
      [viewerId],
    );
    return res.rows as Playlist[];
  }

  async listPlaylistTracksByPlaylistIds(playlistIds: number[]): Promise<PlaylistTrackRow[]> {
    if (playlistIds.length === 0) return [];
    const res = await dbQuery(
      "SELECT playlist_id, track_id, friend_id, position FROM playlist_tracks WHERE playlist_id = ANY($1) ORDER BY position ASC",
      [playlistIds],
    );
    return res.rows as PlaylistTrackRow[];
  }

  /** A new playlist owned by `ownerId`, with its owner's name. */
  async createPlaylistWithClient(
    client: Queryable,
    name: string,
    ownerId: string,
    visibility: PlaylistVisibility = "household",
  ): Promise<Playlist> {
    const res = await client.query<Playlist>(
      `WITH created AS (
         INSERT INTO playlists (name, owner_id, visibility) VALUES ($1, $2, $3) RETURNING *
       )
       SELECT created.*, u.name AS owner_name
       FROM created LEFT JOIN users u ON u.id = created.owner_id`,
      [name, ownerId, visibility],
    );
    return res.rows[0] as Playlist;
  }

  async findPlaylistById(id: number, viewerId: string): Promise<Playlist | null> {
    const res = await dbQuery(
      `SELECT p.*, u.name AS owner_name
       FROM playlists p
       LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.id = $1 AND ${playlistVisibleSql("p", "$2")}`,
      [id, viewerId],
    );
    return (res.rows[0] as Playlist | undefined) ?? null;
  }

  /** The playlist's name and ownership, or null when it is missing or not visible. */
  async findPlaylistHeaderById(id: number, viewerId: string): Promise<PlaylistHeader | null> {
    const res = await dbQuery<PlaylistHeader>(HEADER_SQL, [id, viewerId]);
    return res.rows[0] ?? null;
  }

  async findPlaylistHeaderByIdWithClient(
    client: Queryable,
    id: number,
    viewerId: string,
  ): Promise<PlaylistHeader | null> {
    const res = await client.query<PlaylistHeader>(HEADER_SQL, [id, viewerId]);
    return res.rows[0] ?? null;
  }

  async updatePlaylistName(client: Queryable, id: number, name: string): Promise<void> {
    await client.query("UPDATE playlists SET name = $1 WHERE id = $2", [name, id]);
  }

  /** Owner only: the caller checks ownership first. */
  async updatePlaylistVisibility(
    client: Queryable,
    id: number,
    visibility: PlaylistVisibility,
  ): Promise<void> {
    await client.query("UPDATE playlists SET visibility = $1 WHERE id = $2", [visibility, id]);
  }

  async deletePlaylistTracks(client: Queryable, playlistId: number): Promise<void> {
    await client.query("DELETE FROM playlist_tracks WHERE playlist_id = $1", [playlistId]);
  }

  async insertPlaylistTracks(
    client: Queryable,
    playlistId: number,
    tracks: Array<{ track_id: string; friend_id: number; position: number }>,
    onConflictDoNothing = false,
  ): Promise<void> {
    if (tracks.length === 0) return;
    const values = tracks
      .map((_, i) => `($1, $${i * 3 + 2}, $${i * 3 + 3}, $${i * 3 + 4})`)
      .join(",");
    const sql = `INSERT INTO playlist_tracks (playlist_id, track_id, friend_id, position) VALUES ${values}${
      onConflictDoNothing ? " ON CONFLICT DO NOTHING" : ""
    }`;
    const params: (string | number)[] = [playlistId];
    tracks.forEach((track) => {
      params.push(track.track_id, track.friend_id, track.position);
    });
    await client.query(sql, params);
  }

  /** Deletes a playlist the viewer may see; a private one of someone else's is not found. */
  async deletePlaylistById(id: number, viewerId: string): Promise<Playlist | null> {
    return withDbTransaction(async (client) => {
      const visible = await this.findPlaylistHeaderByIdWithClient(client, id, viewerId);
      if (!visible) return null;
      await this.deletePlaylistTracks(client, id);
      const res = await client.query("DELETE FROM playlists WHERE id = $1 RETURNING *", [id]);
      return (res.rows[0] as Playlist | undefined) ?? null;
    });
  }

  async listTrackRefsForPlaylist(
    playlistId: number,
  ): Promise<Array<{ track_id: string; friend_id: number; position: number }>> {
    const res = await dbQuery(
      "SELECT track_id, friend_id, position FROM playlist_tracks WHERE playlist_id = $1 ORDER BY position ASC",
      [playlistId],
    );
    return res.rows as Array<{ track_id: string; friend_id: number; position: number }>;
  }

  async listSpinEntries(playlistId: number): Promise<PlaylistSpinEntry[]> {
    const { rows } = await dbQuery<PlaylistSpinEntry>(
      `SELECT pt.track_id, pt.friend_id, pt.position AS playlist_position,
              t.release_id, t.duration_seconds, t.position AS track_position,
              t.title, t.artist, t.album
       FROM playlist_tracks pt
       LEFT JOIN tracks t ON t.track_id = pt.track_id AND t.friend_id = pt.friend_id
       WHERE pt.playlist_id = $1
       ORDER BY pt.position ASC`,
      [playlistId],
    );
    return rows;
  }

  async findPerformance(
    playlistId: number,
    performanceId?: number,
  ): Promise<PlaylistPerformance | null> {
    const params: number[] = [playlistId];
    const performanceFilter = performanceId == null ? "" : "AND p.id = $2";
    if (performanceId != null) params.push(performanceId);
    const { rows } = await dbQuery<PlaylistPerformance>(
      `SELECT p.id, p.performed_at
       FROM live_set_performances p
       JOIN live_sets s ON s.id = p.live_set_id
       WHERE s.playlist_id = $1 ${performanceFilter}
       ORDER BY p.performed_at DESC
       LIMIT 1`,
      params,
    );
    return rows[0] ?? null;
  }

  async connect(): Promise<PoolClient> {
    return dbPool.connect();
  }

  async upsertTracksWithMetadata(tracks: PlaylistTrackInput[], db: Queryable): Promise<void> {
    if (!tracks.length) return;

    const columns = [
      "title",
      "artist",
      "album",
      "year",
      "styles",
      "genres",
      "duration",
      "discogs_url",
      "apple_music_url",
      "youtube_url",
      "soundcloud_url",
      "album_thumbnail",
      "local_tags",
      "bpm",
      "key",
      "danceability",
      "duration_seconds",
      "notes",
      "local_audio_url",
      // No star_rating: ratings are per profile (#1283), never a playlist's to write.
      "release_id",
      "mood_happy",
      "mood_sad",
      "mood_relaxed",
      "mood_aggressive",
      "username",
    ] as const;

    for (const rawTrack of tracks) {
      if (!rawTrack.track_id || !rawTrack.friend_id) continue;
      const title =
        typeof rawTrack.title === "string" && rawTrack.title.trim().length > 0
          ? rawTrack.title.trim()
          : null;
      const artist =
        typeof rawTrack.artist === "string" && rawTrack.artist.trim().length > 0
          ? rawTrack.artist.trim()
          : null;

      const bpmNumber =
        typeof rawTrack.bpm === "number"
          ? rawTrack.bpm
          : typeof rawTrack.bpm === "string"
            ? Number(rawTrack.bpm)
            : null;
      const durationSecondsNumber =
        typeof rawTrack.duration_seconds === "number"
          ? rawTrack.duration_seconds
          : typeof rawTrack.duration_seconds === "string"
            ? Number(rawTrack.duration_seconds)
            : null;
      const updateValues: Record<(typeof columns)[number], unknown> = {
        title,
        artist,
        album: rawTrack.album ?? null,
        year:
          typeof rawTrack.year === "number" || typeof rawTrack.year === "string"
            ? rawTrack.year
            : null,
        styles: normalizeStringArray(rawTrack.styles),
        genres: normalizeStringArray(rawTrack.genres),
        duration: rawTrack.duration ?? null,
        discogs_url: rawTrack.discogs_url ?? null,
        apple_music_url: rawTrack.apple_music_url ?? null,
        youtube_url: rawTrack.youtube_url ?? null,
        soundcloud_url: rawTrack.soundcloud_url ?? null,
        album_thumbnail: rawTrack.album_thumbnail ?? null,
        local_tags: rawTrack.local_tags ?? null,
        bpm: Number.isFinite(bpmNumber) ? bpmNumber : null,
        key: rawTrack.key ?? null,
        danceability: rawTrack.danceability ?? null,
        duration_seconds: Number.isFinite(durationSecondsNumber) ? durationSecondsNumber : null,
        notes: rawTrack.notes ?? null,
        local_audio_url: rawTrack.local_audio_url ?? null,
        release_id: rawTrack.release_id ?? null,
        mood_happy: rawTrack.mood_happy ?? null,
        mood_sad: rawTrack.mood_sad ?? null,
        mood_relaxed: rawTrack.mood_relaxed ?? null,
        mood_aggressive: rawTrack.mood_aggressive ?? null,
        username: rawTrack.username ?? null,
      };

      const updateParams: unknown[] = [];
      const setClauses: string[] = [];
      let idx = 1;
      for (const col of columns) {
        setClauses.push(`${col} = COALESCE($${idx}, ${col})`);
        updateParams.push(updateValues[col]);
        idx += 1;
      }
      updateParams.push(rawTrack.track_id, rawTrack.friend_id);

      const updateSql = `
        UPDATE tracks
        SET ${setClauses.join(", ")}
        WHERE track_id = $${idx} AND friend_id = $${idx + 1}
        RETURNING track_id;
      `;
      const updateRes = await db.query(updateSql, updateParams);
      if ((updateRes as { rowCount?: number }).rowCount) continue;

      const insertTitle = title ?? rawTrack.track_id;
      const insertArtist = artist ?? "Unknown Artist";
      let username = rawTrack.username;
      if (!username) {
        username = await this.findFriendUsernameById(rawTrack.friend_id);
      }

      if (!username) {
        throw new Error(
          `Cannot insert track ${rawTrack.track_id}: username is required but not found for friend_id ${rawTrack.friend_id}`,
        );
      }

      const insertValues = { ...updateValues, title: insertTitle, artist: insertArtist, username };
      const insertColumns = ["track_id", "friend_id", ...columns] as const;
      const insertParams: unknown[] = [
        rawTrack.track_id,
        rawTrack.friend_id,
        ...columns.map((col) => insertValues[col]),
      ];
      const placeholders = insertColumns.map((_, i) => `$${i + 1}`).join(", ");
      const insertSql = `
        INSERT INTO tracks (${insertColumns.join(", ")})
        VALUES (${placeholders})
        ON CONFLICT (track_id) DO NOTHING;
      `;
      await db.query(insertSql, insertParams);
    }
  }

  /**
   * The playlists a record's tracks are in, as the viewer sees them (#1332):
   * someone else's private playlist is neither listed nor counted. Plays are
   * the record's tracks' spin events, whichever playlist they came through.
   */
  async listPlaylistsForAlbum(
    friendId: number,
    releaseId: string,
    viewerId: string,
  ): Promise<AlbumPlaylistRow[]> {
    const { rows } = await dbQuery<AlbumPlaylistRow>(
      `SELECT p.id, p.name, p.owner_id, u.name AS owner_name, p.visibility,
              COUNT(DISTINCT t.track_id)::int AS track_count,
              COALESCE(SUM(plays.n), 0)::int AS play_count
       FROM (SELECT DISTINCT playlist_id, track_id, friend_id FROM playlist_tracks) pt
       JOIN tracks t ON t.track_id = pt.track_id AND t.friend_id = pt.friend_id
       JOIN playlists p ON p.id = pt.playlist_id
       LEFT JOIN users u ON u.id = p.owner_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS n FROM track_spin_events e
         WHERE e.track_id = t.track_id AND e.friend_id = t.friend_id
       ) plays ON true
       WHERE t.friend_id = $1 AND t.release_id = $2
         AND ${playlistVisibleSql("p", "$3")}
       GROUP BY p.id, p.name, p.owner_id, u.name, p.visibility
       ORDER BY p.name ASC, p.id ASC`,
      [friendId, releaseId, viewerId],
    );
    return rows;
  }
}

export type AlbumPlaylistRow = {
  id: number;
  name: string;
  owner_id: string;
  owner_name: string | null;
  visibility: PlaylistVisibility;
  track_count: number;
  play_count: number;
};

export const playlistRepository = new PlaylistRepository();
