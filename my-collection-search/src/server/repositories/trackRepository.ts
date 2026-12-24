import type { TrackAudioFileFields } from "@groovenet/contracts";
import {
  EMPTY_EMBEDDED_TAGS,
  trackAudioMetadataService,
  type EmbeddedTags,
} from "@/server/services/trackAudioMetadataService";
import { dbQuery } from "@/lib/serverDb";
import { playlistVisibleSql } from "@/server/repositories/playlistRepository";
import { stripNullBytes } from "@/lib/stripNullBytes";
import type { Track } from "@/types/track";
import type { DiscogsTrack } from "@/server/types/discogsTrack";
import {
  hasVectorsSelectSql,
  trackGenresSelectSql,
} from "@/server/repositories/trackGenreRepository";

export type AppleUpgradeCandidate = {
  track_id: string;
  friend_id: number;
  release_id: string | null;
  apple_music_url: string;
  local_audio_url: string;
};

export type TrackLocalAudioRow = Pick<Track, "track_id" | "friend_id" | "local_audio_url">;

export type TrackKeyConfidenceBackfillRow = Pick<
  Track,
  "track_id" | "friend_id" | "key" | "key_confidence"
>;

export type TrackBpmConfidenceBackfillRow = Pick<
  Track,
  "track_id" | "friend_id" | "bpm" | "bpm_confidence"
>;

export type TrackEssentiaBackfillRow = TrackLocalAudioRow &
  Pick<
    Track,
    | "bpm"
    | "key"
    | "danceability"
    | "duration_seconds"
    | "mood_happy"
    | "mood_sad"
    | "mood_relaxed"
    | "mood_aggressive"
  >;

export type CoverArtBackfillCandidateRow = TrackRef & {
  release_id: string | null;
  missing_tracks: string | number;
};

export type TrackRef = Pick<Track, "track_id" | "friend_id">;

type UpdatableTrackFields = Partial<
  Pick<
    Track,
    | "title"
    | "artist"
    | "album"
    | "year"
    | "local_tags"
    | "apple_music_url"
    | "isrc"
    | "local_audio_url"
    | "audio_file_album_art_url"
    | "youtube_url"
    | "soundcloud_url"
    | "duration_seconds"
    | "notes"
    | "bpm"
    | "key"
    | "key_confidence"
    | "bpm_confidence"
    | "danceability"
    | "mood_happy"
    | "mood_sad"
    | "mood_relaxed"
    | "mood_aggressive"
    | "descriptors"
  >
>;

export type UpdateTrackInput = TrackRef &
  Omit<UpdatableTrackFields, "local_audio_url"> &
  TrackAudioFileFields & {
    local_audio_url?: string | null;
    /** The provider that supplied the file (#1675); null for built-in sources. */
    audio_provider?: string | null;
    /** What the source knew about the file; stored as jsonb. */
    audio_provenance?: Record<string, unknown> | null;
  };

export type TrackWithLibraryIdentifierRow = Track & {
  library_identifier?: string | null;
  album_label?: string | null;
  hasVectors?: boolean;
};

export type TrackWithAlbumMetadataRow = Track & {
  album_country?: string | null;
  album_label?: string | null;
  album_genres?: string[] | null;
  album_styles?: string[] | null;
};

export type TrackPlaylistMembershipRow = {
  id: number;
  name: string;
  position: number;
};

export type OrderedTrackRow = TrackWithLibraryIdentifierRow & {
  hasVectors?: boolean;
  ord: number;
};

export type TrackReindexRow = TrackWithLibraryIdentifierRow;
export type TrackAnalysisBulkUpdate = Pick<Track, "local_audio_url"> &
  TrackAudioFileFields & {
    bpm?: number | null;
    key?: string | null;
    key_confidence?: number | null;
    bpm_confidence?: number | null;
    danceability?: number | null;
    duration_seconds?: number | null;
  };
export type TrackAudioMetadataRow = Pick<
  Track,
  | "track_id"
  | "friend_id"
  | "local_audio_url"
  | "audio_file_album_art_url"
  | "year"
  | "composer"
  | "release_id"
>;

const UPDATABLE_COLUMNS = {
  audio_source: "audio_source",
  audio_codec: "audio_codec",
  audio_container: "audio_container",
  audio_sample_rate: "audio_sample_rate",
  audio_bit_depth: "audio_bit_depth",
  audio_bitrate: "audio_bitrate",
  audio_channels: "audio_channels",
  audio_size_bytes: "audio_size_bytes",
  audio_lossless: "audio_lossless",
  audio_probed_at: "audio_probed_at",
  audio_provider: "audio_provider",
  audio_provenance: "audio_provenance",

  title: "title",
  artist: "artist",
  album: "album",
  year: "year",
  local_tags: "local_tags",
  apple_music_url: "apple_music_url",
  isrc: "isrc",
  youtube_url: "youtube_url",
  soundcloud_url: "soundcloud_url",
  local_audio_url: "local_audio_url",
  audio_file_album_art_url: "audio_file_album_art_url",
  duration_seconds: "duration_seconds",
  notes: "notes",
  bpm: "bpm",
  key: "key",
  key_confidence: "key_confidence",
  bpm_confidence: "bpm_confidence",
  danceability: "danceability",
  mood_happy: "mood_happy",
  mood_sad: "mood_sad",
  mood_relaxed: "mood_relaxed",
  mood_aggressive: "mood_aggressive",
  // star_rating is not here: ratings are per profile (track_ratings, #1283).
  descriptors: "descriptors",
} as const;

export type AudioBackfillCandidate = {
  track_id: string;
  friend_id: number;
  local_audio_url: string;
  audio_source: NonNullable<TrackAudioFileFields["audio_source"]> | null;
  audio_probed_at: Date | string | null;
};

export type EmbeddedTagsCandidate = {
  track_id: string;
  friend_id: number;
  local_audio_url: string;
  embedded_tags_read_at: Date | string | null;
};

export type IsrcCandidate = {
  track_id: string;
  friend_id: number;
  apple_music_url: string | null;
  isrc: string | null;
  isrc_checked_at: Date | string | null;
};

export type IsrcResult = { track_id: string; friend_id: number; isrc: string | null };

export type StorageStats = {
  tracks: number;
  by_source: {
    source: NonNullable<TrackAudioFileFields["audio_source"]> | null;
    files: number;
    size_bytes: number;
  }[];
  by_codec: { codec: string | null; lossless: boolean | null; files: number; size_bytes: number }[];
};

export class TrackRepository {
  /** Local-file counts and sizes grouped by stored metadata, never by walking the disk (#1051). */
  async getStorageStats(): Promise<StorageStats> {
    const files = `deleted_at IS NULL AND local_audio_url IS NOT NULL AND local_audio_url <> ''`;
    const [tracks, source, codec] = await Promise.all([
      dbQuery<{ count: string }>(`SELECT COUNT(*) AS count FROM tracks WHERE deleted_at IS NULL`),
      dbQuery<{ source: StorageStats["by_source"][number]["source"]; files: string; size: string }>(
        `SELECT audio_source AS source, COUNT(*) AS files, COALESCE(SUM(audio_size_bytes), 0) AS size
           FROM tracks WHERE ${files} GROUP BY audio_source ORDER BY size DESC, files DESC`,
      ),
      dbQuery<{ codec: string | null; lossless: boolean | null; files: string; size: string }>(
        `SELECT audio_codec AS codec, bool_or(audio_lossless) AS lossless, COUNT(*) AS files,
                COALESCE(SUM(audio_size_bytes), 0) AS size
           FROM tracks WHERE ${files} GROUP BY audio_codec ORDER BY size DESC, files DESC`,
      ),
    ]);
    return {
      tracks: Number(tracks.rows[0]?.count ?? 0),
      by_source: source.rows.map((r) => ({
        source: r.source,
        files: Number(r.files),
        size_bytes: Number(r.size),
      })),
      by_codec: codec.rows.map((r) => ({
        codec: r.codec,
        lossless: r.lossless,
        files: Number(r.files),
        size_bytes: Number(r.size),
      })),
    };
  }

  /**
   * Tracks whose file came from YouTube or SoundCloud and that also have an
   * Apple Music link (#1053): the ones that can be upgraded. `track_id` null
   * means every library.
   */
  async listAppleUpgradeCandidates(
    where: { track_id?: string; friend_id?: number } = {},
  ): Promise<AppleUpgradeCandidate[]> {
    const { rows } = await dbQuery<AppleUpgradeCandidate>(
      `SELECT track_id, friend_id, release_id, apple_music_url, local_audio_url
         FROM tracks
        WHERE deleted_at IS NULL
          AND audio_source IN ('youtube', 'soundcloud')
          AND local_audio_url IS NOT NULL AND local_audio_url <> ''
          AND apple_music_url IS NOT NULL AND btrim(apple_music_url) <> ''
          AND ($1::text IS NULL OR track_id = $1)
          AND ($2::int IS NULL OR friend_id = $2)
        ORDER BY friend_id, track_id`,
      [where.track_id ?? null, where.friend_id ?? null],
    );
    return rows;
  }

  /** Live tracks with a local file, for the audio-metadata backfill (#1049). */
  async listAudioBackfillCandidates(friendId?: number): Promise<AudioBackfillCandidate[]> {
    const { rows } = await dbQuery<AudioBackfillCandidate>(
      `SELECT track_id, friend_id, local_audio_url, audio_source, audio_probed_at
         FROM tracks
        WHERE deleted_at IS NULL
          AND local_audio_url IS NOT NULL
          AND local_audio_url <> ''
          AND ($1::int IS NULL OR friend_id = $1)
        ORDER BY friend_id, track_id`,
      [friendId ?? null],
    );
    return rows;
  }

  async listEmbeddedTagsCandidates(friendId?: number): Promise<EmbeddedTagsCandidate[]> {
    const { rows } = await dbQuery<EmbeddedTagsCandidate>(
      `SELECT track_id, friend_id, local_audio_url, embedded_tags_read_at
         FROM tracks
        WHERE deleted_at IS NULL
          AND local_audio_url IS NOT NULL
          AND local_audio_url <> ''
          AND ($1::int IS NULL OR friend_id = $1)
        ORDER BY friend_id, track_id`,
      [friendId ?? null],
    );
    return rows;
  }

  /** Every live track, so the ISRC backfill can report the ones with no Apple Music link too (#1156). */
  async listIsrcCandidates(friendId?: number): Promise<IsrcCandidate[]> {
    const { rows } = await dbQuery<IsrcCandidate>(
      `SELECT track_id, friend_id, apple_music_url, isrc, isrc_checked_at
         FROM tracks
        WHERE deleted_at IS NULL
          AND ($1::int IS NULL OR friend_id = $1)
        ORDER BY friend_id, track_id`,
      [friendId ?? null],
    );
    return rows;
  }

  /**
   * Store the ISRCs Apple returned and stamp `isrc_checked_at`. A null ISRC is
   * recorded as checked so the next run skips the track; one write per batch.
   */
  async saveIsrcs(results: IsrcResult[]): Promise<void> {
    if (results.length === 0) return;
    await dbQuery(
      `UPDATE tracks t
          SET isrc = r.isrc, isrc_checked_at = now()
         FROM unnest($1::text[], $2::int[], $3::text[]) AS r(track_id, friend_id, isrc)
        WHERE t.track_id = r.track_id AND t.friend_id = r.friend_id`,
      [results.map((r) => r.track_id), results.map((r) => r.friend_id), results.map((r) => r.isrc)],
    );
  }

  /** Forget the ISRC and its check: the Apple Music link it came from changed (#1156). */
  async clearIsrc(trackId: string, friendId: number): Promise<void> {
    await dbQuery(
      `UPDATE tracks SET isrc = NULL, isrc_checked_at = NULL WHERE track_id = $1 AND friend_id = $2`,
      [trackId, friendId],
    );
  }

  async upsertDiscogsTrackByTrackIdUsername(
    track: DiscogsTrack,
    friendId: number,
  ): Promise<Track | null> {
    const { rows } = await dbQuery<Track>(
      `
      INSERT INTO tracks (
        track_id, title, artist, album, year,
        styles, genres, duration, position,
        discogs_url, album_thumbnail,
        bpm, key, notes, local_tags,
        apple_music_url, duration_seconds, username, friend_id, release_id,
        date_added
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,
        $10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
      )
      ON CONFLICT (track_id, username)
      DO UPDATE SET
        title            = EXCLUDED.title,
        artist           = EXCLUDED.artist,
        album            = EXCLUDED.album,
        year             = EXCLUDED.year,
        styles           = EXCLUDED.styles,
        genres           = EXCLUDED.genres,
        duration         = EXCLUDED.duration,
        position         = EXCLUDED.position,
        discogs_url      = EXCLUDED.discogs_url,
        album_thumbnail  = EXCLUDED.album_thumbnail,
        duration_seconds = EXCLUDED.duration_seconds,
        friend_id        = EXCLUDED.friend_id,
        release_id       = EXCLUDED.release_id,
        date_added       = COALESCE(EXCLUDED.date_added, tracks.date_added)
        -- URL fields intentionally excluded to preserve manually-added values.
        -- deleted_at intentionally excluded: soft-deleted tracks stay deleted on re-import.
      WHERE tracks.deleted_at IS NULL
      RETURNING *
      `,
      [
        track.track_id,
        track.title,
        track.artist,
        track.album,
        track.year,
        track.styles,
        track.genres,
        track.duration,
        track.position,
        track.discogs_url,
        track.album_thumbnail,
        track.bpm,
        track.key,
        track.notes,
        track.local_tags,
        track.apple_music_url,
        track.duration_seconds,
        track.username,
        friendId,
        track.release_id,
        track.date_added ?? null,
      ],
    );
    // Returns null when the track is soft-deleted (upsert WHERE clause prevents update).
    return rows[0] ?? null;
  }

  async softDeleteTrack(trackId: string, friendId: number): Promise<Track | null> {
    const { rows } = await dbQuery<Track>(
      `
      UPDATE tracks
      SET deleted_at = NOW()
      WHERE track_id = $1 AND friend_id = $2 AND deleted_at IS NULL
      RETURNING *
      `,
      [trackId, friendId],
    );
    return rows[0] ?? null;
  }

  async restoreTrack(trackId: string, friendId: number): Promise<Track | null> {
    const { rows } = await dbQuery<Track>(
      `
      UPDATE tracks
      SET deleted_at = NULL
      WHERE track_id = $1 AND friend_id = $2 AND deleted_at IS NOT NULL
      RETURNING *
      `,
      [trackId, friendId],
    );
    return rows[0] ?? null;
  }

  async findDeletedTracks(
    friendId?: number,
    limit = 100,
    offset = 0,
  ): Promise<{ tracks: Track[]; total: number }> {
    const where: string[] = ["deleted_at IS NOT NULL"];
    const params: unknown[] = [];
    if (friendId !== undefined) {
      params.push(friendId);
      where.push(`friend_id = $${params.length}`);
    }
    const whereClause = where.join(" AND ");

    const countResult = await dbQuery<{ count: string }>(
      `SELECT COUNT(*)::int AS count FROM tracks WHERE ${whereClause}`,
      params,
    );
    const total = Number(countResult.rows[0]?.count ?? 0);

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const { rows } = await dbQuery<Track>(
      `
      SELECT *
      FROM tracks
      WHERE ${whereClause}
      ORDER BY deleted_at DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
      `,
      [...params, limit, offset],
    );
    return { tracks: rows, total };
  }

  async findTrackWithLocalAudio(
    trackId: string,
    friendId: number,
  ): Promise<TrackLocalAudioRow | null> {
    const { rows } = await dbQuery<TrackLocalAudioRow>(
      `
      SELECT track_id, friend_id, local_audio_url
      FROM tracks
      WHERE track_id = $1 AND friend_id = $2
      LIMIT 1
      `,
      [trackId, friendId],
    );
    return rows[0] ?? null;
  }

  async findTracksMissingDurationWithLocalM4a(): Promise<TrackLocalAudioRow[]> {
    const { rows } = await dbQuery<TrackLocalAudioRow>(
      `
      SELECT track_id, friend_id, local_audio_url
      FROM tracks
      WHERE duration_seconds IS NULL
        AND local_audio_url LIKE '%.m4a'
      `,
    );
    return rows;
  }

  async findTracksForEssentiaBackfill(
    friendId: number | null,
    limit?: number,
  ): Promise<TrackEssentiaBackfillRow[]> {
    const query = `
      SELECT
        track_id,
        friend_id,
        local_audio_url,
        bpm,
        key,
        danceability,
        duration_seconds,
        mood_happy,
        mood_sad,
        mood_relaxed,
        mood_aggressive
      FROM tracks
      WHERE local_audio_url IS NOT NULL
        AND local_audio_url <> ''
        ${friendId !== null ? "AND friend_id = $1" : ""}
      ORDER BY friend_id, track_id
      ${limit ? `LIMIT $${friendId !== null ? 2 : 1}` : ""}
    `;

    const { rows } = await dbQuery<TrackEssentiaBackfillRow>(
      query,
      friendId !== null ? (limit ? [friendId, limit] : [friendId]) : limit ? [limit] : [],
    );
    return rows;
  }

  /**
   * Albums the bulk artwork matcher (#494) should look at: art never chosen by
   * anyone (album_art_source IS NULL), never matched before, and with at least
   * one downloaded track to pull embedded Apple Music art from. One row per
   * album; track_id is any downloaded track on it.
   */
  async findCoverArtBackfillCandidates(
    friendId: number | null,
  ): Promise<CoverArtBackfillCandidateRow[]> {
    const query = `
      SELECT
        MIN(t.track_id) AS track_id,
        t.friend_id,
        t.release_id::text AS release_id,
        COUNT(*) AS missing_tracks
      FROM tracks t
      JOIN albums a
        ON a.release_id::text = t.release_id::text
       AND a.friend_id = t.friend_id
      WHERE t.local_audio_url IS NOT NULL
        AND t.local_audio_url <> ''
        AND t.deleted_at IS NULL
        AND a.album_art_source IS NULL
        AND a.art_match_status IS NULL
        ${friendId !== null ? "AND t.friend_id = $1" : ""}
      GROUP BY t.friend_id, t.release_id::text
    `;

    const { rows } = await dbQuery<CoverArtBackfillCandidateRow>(
      query,
      friendId !== null ? [friendId] : [],
    );
    return rows;
  }

  /** Counts only the playlists the viewer may see (#1284). */
  async getPlaylistCountsForTracks(
    trackRefs: TrackRef[],
    viewerId: string,
  ): Promise<Record<string, number>> {
    if (!trackRefs || trackRefs.length === 0) return {};

    const values: string[] = [];
    const params: Array<string | number> = [];
    trackRefs.forEach((ref, idx) => {
      const offset = idx * 2;
      values.push(`($${offset + 1}::text, $${offset + 2}::integer)`);
      params.push(ref.track_id, ref.friend_id);
    });
    params.push(viewerId);
    const viewerParam = `$${params.length}::uuid`;

    const { rows } = await dbQuery<{
      track_id: string;
      friend_id: number;
      count: string | number;
    }>(
      `
      WITH refs(track_id, friend_id) AS (
        VALUES ${values.join(", ")}
      )
      SELECT
        r.track_id,
        r.friend_id,
        COUNT(DISTINCT pt.playlist_id) AS count
      FROM refs r
      LEFT JOIN playlist_tracks pt
        ON pt.track_id = r.track_id AND pt.friend_id = r.friend_id
        AND EXISTS (
          SELECT 1 FROM playlists p
          WHERE p.id = pt.playlist_id AND ${playlistVisibleSql("p", viewerParam)}
        )
      GROUP BY r.track_id, r.friend_id
      `,
      params,
    );

    const result: Record<string, number> = {};
    for (const row of rows) {
      const key = `${row.track_id}:${row.friend_id}`;
      result[key] = Number(row.count);
    }

    for (const ref of trackRefs) {
      const key = `${ref.track_id}:${ref.friend_id}`;
      if (!(key in result)) result[key] = 0;
    }

    return result;
  }

  async listTrackIdsByFriendAndReleaseIds(
    friendId: number,
    releaseIds: string[],
  ): Promise<string[]> {
    if (releaseIds.length === 0) return [];
    const { rows } = await dbQuery<{ track_id: string }>(
      `
      SELECT track_id
      FROM tracks
      WHERE friend_id = $1 AND release_id = ANY($2::text[])
      `,
      [friendId, releaseIds],
    );
    return rows.map((row) => row.track_id);
  }

  async deleteTracksByFriendAndReleaseIds(friendId: number, releaseIds: string[]): Promise<number> {
    if (releaseIds.length === 0) return 0;
    const result = await dbQuery(
      "DELETE FROM tracks WHERE friend_id = $1 AND release_id = ANY($2::text[])",
      [friendId, releaseIds],
    );
    return result.rowCount ?? 0;
  }

  async findTracksByRefsPreservingOrder(tracks: TrackRef[]): Promise<OrderedTrackRow[]> {
    if (tracks.length === 0) return [];

    const values: string[] = [];
    const params: Array<string | number> = [];
    let p = 1;
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      values.push(`($${p++}::text,$${p++}::int,$${p++}::int)`);
      params.push(t.track_id, t.friend_id, i);
    }

    const { rows } = await dbQuery<OrderedTrackRow>(
      `
      SELECT
        t.*,
        COALESCE(a.library_identifier, t.library_identifier) AS library_identifier,
        ${hasVectorsSelectSql("t")},
        ${trackGenresSelectSql("t")},
        v.ord
      FROM (VALUES ${values.join(",")}) AS v(track_id, friend_id, ord)
      JOIN tracks t
        ON t.track_id = v.track_id AND t.friend_id = v.friend_id
      LEFT JOIN albums a
        ON t.release_id = a.release_id AND t.friend_id = a.friend_id
      ORDER BY v.ord
      `,
      params,
    );
    return rows;
  }

  async findTrackByTrackIdAndFriendId(
    trackId: string,
    friendId: number,
  ): Promise<TrackWithLibraryIdentifierRow | null> {
    const { rows } = await dbQuery<TrackWithLibraryIdentifierRow>(
      `
      SELECT
        t.*,
        a.library_identifier,
        a.label AS album_label,
        ${hasVectorsSelectSql("t")},
        ${trackGenresSelectSql("t")}
      FROM tracks t
      LEFT JOIN albums a ON t.release_id = a.release_id AND t.friend_id = a.friend_id
      WHERE t.track_id = $1 AND t.friend_id = $2
      LIMIT 1
      `,
      [trackId, friendId],
    );
    return rows[0] ?? null;
  }

  async findTrackByTrackIdAndFriendIdWithLibraryFallback(
    trackId: string,
    friendId: number,
  ): Promise<TrackWithLibraryIdentifierRow | null> {
    const { rows } = await dbQuery<TrackWithLibraryIdentifierRow>(
      `
      SELECT
        t.*,
        COALESCE(a.library_identifier, t.library_identifier) AS library_identifier,
        ${hasVectorsSelectSql("t")},
        ${trackGenresSelectSql("t")}
      FROM tracks t
      LEFT JOIN albums a
        ON t.release_id = a.release_id AND t.friend_id = a.friend_id
      WHERE t.track_id = $1 AND t.friend_id = $2
      LIMIT 1
      `,
      [trackId, friendId],
    );
    return rows[0] ?? null;
  }

  /** The playlists the viewer may see that hold this track (#1284). */
  async listPlaylistsForTrack(
    trackId: string,
    friendId: number,
    viewerId: string,
  ): Promise<TrackPlaylistMembershipRow[]> {
    const { rows } = await dbQuery<TrackPlaylistMembershipRow>(
      `
      SELECT
        p.id,
        p.name,
        pt.position
      FROM playlist_tracks pt
      JOIN playlists p ON p.id = pt.playlist_id
      WHERE pt.track_id = $1 AND pt.friend_id = $2 AND ${playlistVisibleSql("p", "$3")}
      ORDER BY p.name ASC, pt.position ASC
      `,
      [trackId, friendId, viewerId],
    );
    return rows;
  }

  /** Every track with a stored key, to recompute against the saved analysis JSON (#524). */
  async findTracksWithKeyForRecompute(
    friendId: number | null,
    limit?: number,
  ): Promise<TrackKeyConfidenceBackfillRow[]> {
    const query = `
      SELECT track_id, friend_id, key, key_confidence
      FROM tracks
      WHERE key IS NOT NULL
        ${friendId !== null ? "AND friend_id = $1" : ""}
      ORDER BY friend_id, track_id
      ${limit ? `LIMIT $${friendId !== null ? 2 : 1}` : ""}
    `;

    const { rows } = await dbQuery<TrackKeyConfidenceBackfillRow>(
      query,
      friendId !== null ? (limit ? [friendId, limit] : [friendId]) : limit ? [limit] : [],
    );
    return rows;
  }

  /** Every track with a stored BPM, to fill bpm_confidence from the saved analysis JSON (#531). */
  async findTracksWithBpmForConfidence(
    friendId: number | null,
    limit?: number,
  ): Promise<TrackBpmConfidenceBackfillRow[]> {
    const params: number[] = [];
    if (friendId !== null) params.push(friendId);
    if (limit) params.push(limit);
    const { rows } = await dbQuery<TrackBpmConfidenceBackfillRow>(
      `
      SELECT track_id, friend_id, bpm, bpm_confidence
      FROM tracks
      WHERE bpm IS NOT NULL
        AND bpm_confidence IS NULL
        ${friendId !== null ? "AND friend_id = $1" : ""}
      ORDER BY friend_id, track_id
      ${limit ? `LIMIT $${params.length}` : ""}
    `,
      params,
    );
    return rows;
  }

  async updateTrackFields(data: UpdateTrackInput): Promise<TrackWithLibraryIdentifierRow | null> {
    const { track_id, friend_id, ...fields } = data;
    if (!track_id || !friend_id) return null;

    let embedded: EmbeddedTags | null | undefined;
    if (fields.local_audio_url !== undefined) {
      const inspected = await trackAudioMetadataService.inspectLocalAudio(
        fields.local_audio_url,
        fields.audio_source,
      );
      Object.assign(fields, inspected.fields);
      embedded = inspected.tags;
    }
    const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
    if (entries.length === 0) {
      return this.findTrackByTrackIdAndFriendId(track_id, friend_id);
    }

    const setClauses: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    for (const [key, value] of entries) {
      if (!(key in UPDATABLE_COLUMNS)) continue;
      const col = UPDATABLE_COLUMNS[key as keyof typeof UPDATABLE_COLUMNS];
      if (col === "duration_seconds" || col === "bpm") {
        setClauses.push(`${col} = $${idx}::integer`);
      } else {
        setClauses.push(`${col} = $${idx}`);
      }
      values.push(typeof value === "string" ? stripNullBytes(value) : value);
      idx++;
    }

    if (setClauses.length === 0) {
      return this.findTrackByTrackIdAndFriendId(track_id, friend_id);
    }

    values.push(track_id, friend_id);
    await dbQuery(
      `
      UPDATE tracks
      SET ${setClauses.join(", ")}
      WHERE track_id = $${idx} AND friend_id = $${idx + 1}
      `,
      values,
    );
    if (embedded !== undefined) await this.saveEmbeddedTagsQuietly(track_id, friend_id, embedded);

    return this.findTrackByTrackIdAndFriendId(track_id, friend_id);
  }

  async updateTrackLocalAudioUrl(
    trackId: string,
    friendId: number,
    localAudioUrl: string,
  ): Promise<void> {
    await this.updateTrackFields({
      track_id: trackId,
      friend_id: friendId,
      local_audio_url: localAudioUrl,
    });
  }

  async findTrackByTrackIdAndFriendIdRaw(trackId: string, friendId: number): Promise<Track | null> {
    const { rows } = await dbQuery<Track>(
      "SELECT * FROM tracks WHERE track_id = $1 AND friend_id = $2 LIMIT 1",
      [trackId, friendId],
    );
    return rows[0] ?? null;
  }

  async findTrackWithAlbumMetadata(
    trackId: string,
    friendId: number,
  ): Promise<TrackWithAlbumMetadataRow | null> {
    const { rows } = await dbQuery<TrackWithAlbumMetadataRow>(
      `
      SELECT
        t.*,
        a.country AS album_country,
        a.label AS album_label,
        ${trackGenresSelectSql("t")}
      FROM tracks t
      LEFT JOIN albums a ON t.release_id = a.release_id AND t.friend_id = a.friend_id
      WHERE t.track_id = $1 AND t.friend_id = $2
      LIMIT 1
      `,
      [trackId, friendId],
    );
    return rows[0] ?? null;
  }

  async findTrackAudioMetadata(
    trackId: string,
    friendId: number,
  ): Promise<TrackAudioMetadataRow | null> {
    const { rows } = await dbQuery<TrackAudioMetadataRow>(
      `
      SELECT track_id, friend_id, local_audio_url, audio_file_album_art_url, year, composer, release_id
      FROM tracks
      WHERE track_id = $1 AND friend_id = $2
      LIMIT 1
      `,
      [trackId, friendId],
    );
    return rows[0] ?? null;
  }

  async findTracksByTrackId(trackId: string): Promise<Track[]> {
    const { rows } = await dbQuery<Track>("SELECT * FROM tracks WHERE track_id = $1", [trackId]);
    return rows;
  }

  async updateTrackAnalysisByTrackId(
    trackId: string,
    updates: TrackAnalysisBulkUpdate,
  ): Promise<void> {
    const sets: string[] = [];
    const vals: unknown[] = [];
    let i = 1;

    let embedded: EmbeddedTags | null | undefined;
    if (updates.local_audio_url !== undefined) {
      const inspected = await trackAudioMetadataService.inspectLocalAudio(
        updates.local_audio_url,
        updates.audio_source,
      );
      embedded = inspected.tags;
      for (const [column, value] of Object.entries(inspected.fields)) {
        sets.push(`${column} = $${i++}`);
        vals.push(value);
      }
    }
    if (typeof updates.local_audio_url === "string") {
      sets.push(`local_audio_url = $${i++}`);
      vals.push(updates.local_audio_url);
    }
    if (typeof updates.bpm === "number") {
      sets.push(`bpm = $${i++}`);
      vals.push(updates.bpm);
    } else if (updates.bpm === null) {
      sets.push(`bpm = $${i++}`);
      vals.push(null);
    }
    if (typeof updates.bpm_confidence === "number") {
      sets.push(`bpm_confidence = $${i++}`);
      vals.push(updates.bpm_confidence);
    } else if (updates.bpm_confidence === null) {
      sets.push(`bpm_confidence = $${i++}`);
      vals.push(null);
    }
    if (typeof updates.key === "string") {
      sets.push(`key = $${i++}`);
      vals.push(updates.key);
    } else if (updates.key === null) {
      sets.push(`key = $${i++}`);
      vals.push(null);
    }
    if (typeof updates.key_confidence === "number") {
      sets.push(`key_confidence = $${i++}`);
      vals.push(updates.key_confidence);
    } else if (updates.key_confidence === null) {
      sets.push(`key_confidence = $${i++}`);
      vals.push(null);
    }
    if (typeof updates.danceability === "number") {
      sets.push(`danceability = $${i++}`);
      vals.push(updates.danceability);
    } else if (updates.danceability === null) {
      sets.push(`danceability = $${i++}`);
      vals.push(null);
    }
    if (typeof updates.duration_seconds === "number") {
      sets.push(`duration_seconds = $${i++}`);
      vals.push(updates.duration_seconds);
    } else if (updates.duration_seconds === null) {
      sets.push(`duration_seconds = $${i++}`);
      vals.push(null);
    }

    if (sets.length === 0) return;

    vals.push(trackId);
    await dbQuery(`UPDATE tracks SET ${sets.join(", ")} WHERE track_id = $${i}`, vals);
    if (embedded !== undefined) await this.saveEmbeddedTagsQuietly(trackId, null, embedded);
  }

  /**
   * Store what a file's tags say (#673). `null` means the file is gone, so the
   * file-derived genre and lyrics are cleared.
   *
   * No-overwrite rule, by field:
   * - `composer` is the shared `tracks.composer` that Discogs or a person may
   *   fill, so it is written only while empty. There is no provenance column:
   *   whatever is there wins, and a changed file never replaces it.
   * - `audio_file_genre` and `track_lyrics` (source `embedded`) belong to the
   *   file alone; a re-read refreshes them. A lyrics row whose source is `user`
   *   is never touched.
   *
   * `friendId` null applies to every library holding the track, as the upload
   * path does.
   *
   * Returns the friends whose row had its composer filled by this call (#1169):
   * composer feeds the identity and context text, so those rows need new
   * embeddings. A composer that was already there, or a file without one,
   * fills nothing. Postgres 15 has no `OLD` in `RETURNING`, so the prior value
   * comes from a self-join on the row being updated.
   */
  async saveEmbeddedTags(
    trackId: string,
    friendId: number | null,
    tags: EmbeddedTags | null,
  ): Promise<{ composerFilledFor: number[] }> {
    const t = tags ?? EMPTY_EMBEDDED_TAGS;
    const composer = t.composer === null ? null : stripNullBytes(t.composer);
    const genres = t.genres.map(stripNullBytes).filter((genre) => genre.length > 0);
    const lyrics = t.lyrics === null ? null : stripNullBytes(t.lyrics);
    const updated = await dbQuery<{ friend_id: number; composer_filled: boolean }>(
      `UPDATE tracks
          SET composer = CASE WHEN COALESCE(prev.composer, '') = '' THEN COALESCE($3::text, prev.composer) ELSE prev.composer END,
              audio_file_genre = $4::text[],
              embedded_tags_read_at = now()
         FROM tracks prev
        WHERE tracks.track_id = $1 AND ($2::int IS NULL OR tracks.friend_id = $2)
          AND prev.track_id = tracks.track_id AND prev.username = tracks.username
        RETURNING tracks.friend_id,
                  (COALESCE(prev.composer, '') = '' AND COALESCE($3::text, '') <> '') AS composer_filled`,
      [trackId, friendId, composer, genres.length > 0 ? genres : null],
    );
    if (lyrics) {
      await dbQuery(
        `INSERT INTO track_lyrics (track_id, friend_id, lyrics, source)
         SELECT track_id, friend_id, $3, 'embedded'
           FROM tracks WHERE track_id = $1 AND ($2::int IS NULL OR friend_id = $2)
         ON CONFLICT (track_id, friend_id) DO UPDATE
           SET lyrics = EXCLUDED.lyrics, updated_at = now()
           WHERE track_lyrics.source = 'embedded'`,
        [trackId, friendId, lyrics],
      );
    } else {
      await dbQuery(
        `DELETE FROM track_lyrics
          WHERE track_id = $1 AND ($2::int IS NULL OR friend_id = $2) AND source = 'embedded'`,
        [trackId, friendId],
      );
    }
    return {
      composerFilledFor: updated.rows
        .filter((row) => row.composer_filled)
        .map((row) => row.friend_id),
    };
  }

  /** The write paths must never fail a download or upload over a tag problem. */
  private async saveEmbeddedTagsQuietly(
    trackId: string,
    friendId: number | null,
    tags: EmbeddedTags | null,
  ): Promise<void> {
    try {
      await this.saveEmbeddedTags(trackId, friendId, tags);
    } catch (error) {
      console.error("Failed to store embedded tags (track_id=%s):", trackId, error);
    }
  }

  async updateTrackNotesAndTagsByTrackId(
    trackId: string,
    localTags: string,
    notes: string,
  ): Promise<void> {
    await dbQuery(`UPDATE tracks SET local_tags = $1, notes = $2 WHERE track_id = $3`, [
      localTags,
      notes,
      trackId,
    ]);
  }

  async updateTrackAudioFileAlbumArtUrl(
    trackId: string,
    friendId: number,
    audioFileAlbumArtUrl: string,
  ): Promise<void> {
    await dbQuery(
      `
      UPDATE tracks
      SET audio_file_album_art_url = $1
      WHERE track_id = $2 AND friend_id = $3
      `,
      [audioFileAlbumArtUrl, trackId, friendId],
    );
  }

  async updateTrackYear(trackId: string, friendId: number, year: string): Promise<void> {
    await dbQuery(
      `
      UPDATE tracks
      SET year = $1
      WHERE track_id = $2 AND friend_id = $3
      `,
      [year, trackId, friendId],
    );
  }

  async updateTrackComposer(trackId: string, friendId: number, composer: string): Promise<void> {
    await dbQuery(
      `
      UPDATE tracks
      SET composer = $1
      WHERE track_id = $2 AND friend_id = $3
      `,
      [composer, trackId, friendId],
    );
  }

  async listTracksForReindex(): Promise<TrackReindexRow[]> {
    const { rows } = await dbQuery<TrackReindexRow>(
      `
      SELECT
        t.*,
        a.library_identifier,
        COALESCE(f.username, t.username) AS username
      FROM tracks t
      LEFT JOIN albums a
        ON t.release_id = a.release_id AND t.friend_id = a.friend_id
      LEFT JOIN friends f
        ON t.friend_id = f.id
      `,
    );
    return rows;
  }
}

export const trackRepository = new TrackRepository();
