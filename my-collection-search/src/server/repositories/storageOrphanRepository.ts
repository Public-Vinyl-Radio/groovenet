import { dbQuery } from "@/lib/serverDb";
import type { MissingFileTrack, OrphanFile, PassedAlbum } from "@groovenet/contracts";

export type StoredScan = {
  scanned_at: Date | null;
  duration_ms: number | null;
  error: string | null;
  files_total: number;
  tracks_total: number;
  files: OrphanFile[];
  tracks: MissingFileTrack[];
  passed_total: number;
  passed_files: number;
  passed_bytes: number;
  passed_albums: PassedAlbum[];
};

/** A track of a passed album that has a file (#1719). */
export type PassedAlbumTrack = {
  release_id: string;
  friend_id: number;
  album_title: string;
  album_artist: string;
  album_thumbnail: string | null;
  passed_at: Date | null;
  track_id: string;
  local_audio_url: string;
  audio_source: string | null;
};

export type TrackKey = { track_id: string; friend_id: number };

// A page of a jsonb array, in stored order.
const slice = (column: string, offset: string, limit: string) =>
  `(SELECT COALESCE(jsonb_agg(e ORDER BY n), '[]'::jsonb)
      FROM (SELECT e, n FROM jsonb_array_elements(${column}) WITH ORDINALITY AS t(e, n)
            ORDER BY n OFFSET ${offset} LIMIT ${limit}) page)`;

export const storageOrphanRepository = {
  /** Every track that names an audio file, for the scan to resolve. */
  async listTracksWithAudio(): Promise<MissingFileTrack[]> {
    const { rows } = await dbQuery<MissingFileTrack>(
      `SELECT track_id, username, title, artist, local_audio_url
         FROM tracks
        WHERE local_audio_url IS NOT NULL AND btrim(local_audio_url) <> ''`,
    );
    return rows;
  },

  /** Alternate copies linked beside a track's primary file (#1310): referenced, not orphans. */
  async listAlternateFilenames(): Promise<string[]> {
    const { rows } = await dbQuery<{ filename: string }>(`SELECT filename FROM track_audio_files`);
    return rows.map((row) => row.filename);
  },

  /**
   * Tracks of `passed` albums that name a file (#1719), joined on `friend_id` and
   * `release_id`. `only` narrows it to the given albums.
   */
  async listPassedAlbumTracks(
    only?: Array<{ release_id: string; friend_id: number }>,
  ): Promise<PassedAlbumTrack[]> {
    const { rows } = await dbQuery<PassedAlbumTrack>(
      `SELECT a.release_id, a.friend_id, a.title AS album_title, a.artist AS album_artist,
              a.album_thumbnail, a.passed_at,
              t.track_id, t.local_audio_url, t.audio_source
         FROM albums a
         JOIN tracks t ON t.release_id = a.release_id AND t.friend_id = a.friend_id
        WHERE a.ownership = 'passed'
          AND t.local_audio_url IS NOT NULL AND btrim(t.local_audio_url) <> ''
          AND ($1::jsonb IS NULL OR EXISTS (
                SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS o(release_id text, friend_id int)
                 WHERE o.release_id = a.release_id AND o.friend_id = a.friend_id))
        ORDER BY a.friend_id, a.release_id, t.track_id`,
      [only ? JSON.stringify(only) : null],
    );
    return rows;
  },

  /** Alternate files linked to tracks of passed albums. */
  async listPassedAlternates(): Promise<Array<TrackKey & { filename: string }>> {
    const { rows } = await dbQuery<TrackKey & { filename: string }>(
      `SELECT f.track_id, f.friend_id, f.filename
         FROM track_audio_files f
         JOIN tracks t ON t.track_id = f.track_id AND t.friend_id = f.friend_id
         JOIN albums a ON a.release_id = t.release_id AND a.friend_id = t.friend_id
        WHERE a.ownership = 'passed'`,
    );
    return rows;
  },

  /**
   * Every file name a track outside a passed album points at, primary or alternate.
   * A file one of these shares with a passed track is never moved: it is still in use
   * (an album promoted to an owned pressing, #1387, keeps pointing at the same file).
   */
  async listNonPassedFilenames(): Promise<string[]> {
    const { rows } = await dbQuery<{ filename: string }>(
      `WITH passed AS (
         SELECT t.track_id, t.friend_id
           FROM tracks t JOIN albums a ON a.release_id = t.release_id AND a.friend_id = t.friend_id
          WHERE a.ownership = 'passed')
       SELECT t.local_audio_url AS filename FROM tracks t
        WHERE t.local_audio_url IS NOT NULL AND btrim(t.local_audio_url) <> ''
          AND NOT EXISTS (SELECT 1 FROM passed p WHERE p.track_id = t.track_id AND p.friend_id = t.friend_id)
       UNION
       SELECT f.filename FROM track_audio_files f
        WHERE NOT EXISTS (SELECT 1 FROM passed p WHERE p.track_id = f.track_id AND p.friend_id = f.friend_id)`,
    );
    return rows.map((row) => row.filename);
  },

  /** The playlists each given track sits in (names are shown to the owner, never sent to analytics). */
  async listTrackPlaylists(
    tracks: TrackKey[],
  ): Promise<Array<TrackKey & { playlist_id: number; name: string }>> {
    if (tracks.length === 0) return [];
    const { rows } = await dbQuery<TrackKey & { playlist_id: number; name: string }>(
      `SELECT pt.track_id, pt.friend_id, p.id AS playlist_id, p.name
         FROM playlist_tracks pt
         JOIN playlists p ON p.id = pt.playlist_id
         JOIN jsonb_to_recordset($1::jsonb) AS k(track_id text, friend_id int)
           ON k.track_id = pt.track_id AND k.friend_id = pt.friend_id
        ORDER BY p.name`,
      [JSON.stringify(tracks)],
    );
    return rows;
  },

  /** Drops the alternate links of one track (the files are moved by the caller). */
  async removeAlternates(track: TrackKey): Promise<void> {
    await dbQuery(`DELETE FROM track_audio_files WHERE track_id = $1 AND friend_id = $2`, [
      track.track_id,
      track.friend_id,
    ]);
  },

  /** True when the track exists and has no primary file: a restore may link it again. */
  async trackHasNoFile(track: TrackKey): Promise<boolean> {
    const { rows } = await dbQuery<{ empty: boolean }>(
      `SELECT (local_audio_url IS NULL OR btrim(local_audio_url) = '') AS empty
         FROM tracks WHERE track_id = $1 AND friend_id = $2`,
      [track.track_id, track.friend_id],
    );
    return rows[0]?.empty === true;
  },

  async saveResult(scan: {
    scannedAt: Date;
    durationMs: number;
    files: OrphanFile[];
    tracks: MissingFileTrack[];
    passedAlbums: PassedAlbum[];
  }): Promise<void> {
    await dbQuery(
      `INSERT INTO storage_orphan_scan (id, scanned_at, duration_ms, files, tracks, passed_albums, error)
       VALUES (1, $1, $2, $3::jsonb, $4::jsonb, $5::jsonb, NULL)
       ON CONFLICT (id) DO UPDATE
         SET scanned_at = EXCLUDED.scanned_at, duration_ms = EXCLUDED.duration_ms,
             files = EXCLUDED.files, tracks = EXCLUDED.tracks,
             passed_albums = EXCLUDED.passed_albums, error = NULL`,
      [
        scan.scannedAt,
        scan.durationMs,
        JSON.stringify(scan.files),
        JSON.stringify(scan.tracks),
        JSON.stringify(scan.passedAlbums),
      ],
    );
  },

  /** Keeps the previous result; only records why the newest scan failed. */
  async saveError(message: string): Promise<void> {
    await dbQuery(
      `INSERT INTO storage_orphan_scan (id, error) VALUES (1, $1)
       ON CONFLICT (id) DO UPDATE SET error = EXCLUDED.error`,
      [message],
    );
  },

  async getPage(
    limit: number,
    filesOffset: number,
    tracksOffset: number,
    passedOffset = 0,
  ): Promise<StoredScan | null> {
    const { rows } = await dbQuery<StoredScan>(
      `SELECT scanned_at, duration_ms, error,
              jsonb_array_length(files) AS files_total,
              jsonb_array_length(tracks) AS tracks_total,
              ${slice("files", "$2", "$1")} AS files,
              ${slice("tracks", "$3", "$1")} AS tracks,
              jsonb_array_length(passed_albums) AS passed_total,
              COALESCE((SELECT SUM((e->>'file_count')::int) FROM jsonb_array_elements(passed_albums) e), 0) AS passed_files,
              COALESCE((SELECT SUM((e->>'size_bytes')::bigint) FROM jsonb_array_elements(passed_albums) e), 0) AS passed_bytes,
              ${slice("passed_albums", "$4", "$1")} AS passed_albums
         FROM storage_orphan_scan WHERE id = 1`,
      [limit, filesOffset, tracksOffset, passedOffset],
    );
    const row = rows[0];
    if (!row) return null;
    // bigint sums arrive as strings
    return {
      ...row,
      passed_files: Number(row.passed_files),
      passed_bytes: Number(row.passed_bytes),
    };
  },

  /** Totals for the summary line: count and bytes of the stored orphan files. */
  async getFileBytes(): Promise<number> {
    const { rows } = await dbQuery<{ bytes: string | null }>(
      `SELECT SUM((e->>'size_bytes')::bigint) AS bytes
         FROM storage_orphan_scan, jsonb_array_elements(files) AS e WHERE id = 1`,
    );
    return Number(rows[0]?.bytes ?? 0);
  },
};
