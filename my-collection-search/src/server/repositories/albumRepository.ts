import type { Album, Track } from "@/types/track";
import { albumTaxonomySelectSql } from "@/lib/genres/albumTaxonomySql";
import type { AlbumTaxonomyOverrides } from "@/api-contract/schemas";
import { dbQuery } from "@/lib/serverDb";
import type { PoolClient } from "pg";
import type { AlbumOwnership } from "@groovenet/contracts";
import {
  hasVectorsSelectSql,
  trackGenresSelectSql,
} from "@/server/repositories/trackGenreRepository";

type Queryable = Pick<PoolClient, "query">;

export type AlbumCleanupRow = {
  release_id: string;
  friend_id: number;
  title: string;
  artist: string;
  track_count?: number;
};

export type AlbumUpsertInput = Pick<
  Album,
  | "release_id"
  | "friend_id"
  | "title"
  | "artist"
  | "track_count"
  | "year"
  | "genres"
  | "styles"
  | "album_thumbnail"
  | "discogs_url"
  | "date_added"
  | "date_changed"
  | "label"
  | "catalog_number"
  | "country"
  | "format"
  | "album_notes"
  | "album_rating"
  | "purchase_price"
  | "condition"
  | "library_identifier"
> & {
  /**
   * Only on insert (#1384): a wanted release comes in as `wanted`. A
   * re-upsert never changes it; the import's ownership sync does.
   */
  ownership?: AlbumOwnership;
};

export type DiscogsCollectionRepair = {
  release_id: string;
  date_added: string | null;
  discogs_url: string | null;
};

export type AlbumArtSource = "discogs" | "apple_music" | "upload";

export type AlbumArtMatchStatus = "matched" | "mismatch" | "no_reference" | "no_candidate";

export type AlbumArtworkRow = Pick<
  Album,
  "release_id" | "friend_id" | "title" | "artist" | "album_thumbnail"
> & {
  audio_file_album_art_url: string | null;
  album_art_source: AlbumArtSource | null;
  discogs_art_url: string | null;
  apple_music_art_url: string | null;
  art_match_status: AlbumArtMatchStatus | null;
  art_match_distance: number | null;
};

const ALBUM_ARTWORK_COLUMNS = `
  release_id, friend_id, title, artist, album_thumbnail,
  audio_file_album_art_url, album_art_source, discogs_art_url,
  apple_music_art_url, art_match_status, art_match_distance
`;

export class AlbumRepository {
  async getFriendUsernamesByIds(friendIds: number[]): Promise<Map<number, string>> {
    const usernameByFriendId = new Map<number, string>();
    if (friendIds.length === 0) return usernameByFriendId;

    const { rows } = await dbQuery<{ id: number; username: string }>(
      "SELECT id, username FROM friends WHERE id = ANY($1::int[])",
      [friendIds],
    );
    for (const row of rows) {
      usernameByFriendId.set(Number(row.id), String(row.username));
    }
    return usernameByFriendId;
  }

  async getFirstAudioCoverByAlbumRefs(
    refs: Array<{ release_id: string; friend_id: number }>,
  ): Promise<Map<string, string>> {
    const coverByAlbumKey = new Map<string, string>();
    if (refs.length === 0) return coverByAlbumKey;

    const values: string[] = [];
    const params: Array<string | number> = [];
    refs.forEach((ref, idx) => {
      const p = idx * 2;
      values.push(`($${p + 1}::text, $${p + 2}::integer)`);
      params.push(ref.release_id, ref.friend_id);
    });

    const { rows } = await dbQuery<{
      release_id: string;
      friend_id: number;
      audio_file_album_art_url: string;
    }>(
      `
      WITH refs(release_id, friend_id) AS (
        VALUES ${values.join(", ")}
      )
      SELECT DISTINCT ON (t.release_id, t.friend_id)
        t.release_id,
        t.friend_id,
        t.audio_file_album_art_url
      FROM tracks t
      INNER JOIN refs r
        ON r.release_id = t.release_id AND r.friend_id = t.friend_id
      WHERE t.audio_file_album_art_url IS NOT NULL
        AND t.audio_file_album_art_url <> ''
      ORDER BY t.release_id, t.friend_id, t.id ASC
      `,
      params,
    );

    for (const row of rows) {
      coverByAlbumKey.set(`${row.release_id}:${row.friend_id}`, row.audio_file_album_art_url);
    }

    return coverByAlbumKey;
  }

  async getAlbumByReleaseAndFriend(releaseId: string, friendId: number): Promise<Album | null> {
    const { rows } = await dbQuery<Album>(
      `SELECT a.*, ${albumTaxonomySelectSql("a")} FROM albums a WHERE release_id = $1 AND friend_id = $2`,
      [releaseId, friendId],
    );
    return rows[0] ?? null;
  }

  async getTracksByReleaseAndFriend(releaseId: string, friendId: number): Promise<Track[]> {
    const { rows } = await dbQuery<Track>(
      `
      SELECT t.*, ${hasVectorsSelectSql("t")}, ${trackGenresSelectSql("t")}
      FROM tracks t
      WHERE t.release_id = $1 AND t.friend_id = $2
        AND t.deleted_at IS NULL
      ORDER BY t.position
      `,
      [releaseId, friendId],
    );
    return rows;
  }

  async getFriendUsernameById(friendId: number): Promise<string | null> {
    const { rows } = await dbQuery<{ username: string }>(
      "SELECT username FROM friends WHERE id = $1",
      [friendId],
    );
    return rows[0]?.username ?? null;
  }

  async ensureFriendIdByUsername(username: string): Promise<number> {
    const existing = await dbQuery<{ id: number }>("SELECT id FROM friends WHERE username = $1", [
      username,
    ]);
    if (existing.rows.length > 0) return existing.rows[0].id;

    const inserted = await dbQuery<{ id: number }>(
      "INSERT INTO friends (username) VALUES ($1) RETURNING id",
      [username],
    );
    return inserted.rows[0].id;
  }

  async upsertAlbumRecord(
    db: Queryable,
    album: AlbumUpsertInput,
    options?: { preserveManualFields?: boolean; preserveSourceTaxonomy?: boolean },
  ): Promise<Album> {
    const preserveManualFields = options?.preserveManualFields ?? false;
    const manualUpdateSql = preserveManualFields
      ? `
        album_notes = albums.album_notes,
        album_rating = albums.album_rating,
        purchase_price = albums.purchase_price,
        condition = albums.condition,
        library_identifier = albums.library_identifier,
      `
      : `
        album_notes = COALESCE(EXCLUDED.album_notes, albums.album_notes),
        album_rating = COALESCE(EXCLUDED.album_rating, albums.album_rating),
        purchase_price = COALESCE(EXCLUDED.purchase_price, albums.purchase_price),
        condition = COALESCE(EXCLUDED.condition, albums.condition),
        library_identifier = CASE WHEN albums.ownership = 'owned' THEN COALESCE(EXCLUDED.library_identifier, albums.library_identifier) END,
      `;

    const result = await db.query(
      `
      INSERT INTO albums (
        release_id, friend_id, title, artist, year, genres, styles,
        album_thumbnail, discogs_url, date_added, date_changed,
        track_count, label, catalog_number, country, format,
        album_notes, album_rating, purchase_price, condition, library_identifier,
        discogs_art_url, ownership
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21,
        CASE WHEN $8::text ~ '^https?://' THEN $8::text END,
        COALESCE($22::text, 'owned')
      )
      ON CONFLICT (release_id, friend_id)
      DO UPDATE SET
        title = EXCLUDED.title,
        artist = EXCLUDED.artist,
        year = EXCLUDED.year,
        genres = ${options?.preserveSourceTaxonomy ? "albums.genres" : "EXCLUDED.genres"},
        styles = ${options?.preserveSourceTaxonomy ? "albums.styles" : "EXCLUDED.styles"},
        album_thumbnail = EXCLUDED.album_thumbnail,
        discogs_art_url = COALESCE(EXCLUDED.discogs_art_url, albums.discogs_art_url),
        -- Discogs-sourced: an album edit doesn't send them, so a null input
        -- keeps what the import wrote (#847). A re-sync supplies new values.
        discogs_url = COALESCE(EXCLUDED.discogs_url, albums.discogs_url),
        date_added = COALESCE(EXCLUDED.date_added, albums.date_added),
        date_changed = COALESCE(EXCLUDED.date_changed, albums.date_changed),
        track_count = EXCLUDED.track_count,
        label = EXCLUDED.label,
        catalog_number = EXCLUDED.catalog_number,
        country = EXCLUDED.country,
        format = EXCLUDED.format,
        ${manualUpdateSql}
        updated_at = current_timestamp
      RETURNING *
      `,
      [
        album.release_id,
        album.friend_id,
        album.title,
        album.artist,
        album.year,
        album.genres,
        album.styles,
        album.album_thumbnail,
        album.discogs_url,
        album.date_added,
        album.date_changed,
        album.track_count,
        album.label,
        album.catalog_number,
        album.country,
        album.format,
        album.album_notes ?? null,
        album.album_rating ?? null,
        album.purchase_price ?? null,
        album.condition ?? null,
        album.ownership && album.ownership !== "owned" ? null : (album.library_identifier ?? null),
        album.ownership ?? null,
      ],
    );

    return result.rows[0] as Album;
  }

  /**
   * Heal Discogs-sourced fields from the collection listing (#847), without
   * fetching release details. `date_added` follows the listing wherever it
   * differs; `discogs_url` only fills a blank. Neither is ever nulled. Every
   * listed album's tracks then take the album's `date_added`. Leaves
   * `updated_at` alone: that records local edits.
   */
  async repairDiscogsCollectionFields(
    db: Queryable,
    friendId: number,
    entries: DiscogsCollectionRepair[],
  ): Promise<{ albums: string[]; tracks: number }> {
    if (entries.length === 0) return { albums: [], tracks: 0 };
    const releaseIds = entries.map((e) => e.release_id);

    const albums = await db.query<{ release_id: string }>(
      `
      WITH input AS (
        SELECT * FROM unnest($2::text[], $3::text[], $4::text[])
          AS i(release_id, date_added, discogs_url)
      )
      UPDATE albums a SET
        date_added = COALESCE(i.date_added::timestamp, a.date_added),
        discogs_url = COALESCE(NULLIF(a.discogs_url, ''), i.discogs_url)
      FROM input i
      WHERE a.friend_id = $1
        AND a.release_id = i.release_id
        AND (
          (i.date_added IS NOT NULL AND a.date_added IS DISTINCT FROM i.date_added::timestamp)
          OR (NULLIF(a.discogs_url, '') IS NULL AND i.discogs_url IS NOT NULL)
        )
      RETURNING a.release_id
      `,
      [friendId, releaseIds, entries.map((e) => e.date_added), entries.map((e) => e.discogs_url)],
    );

    const tracks = await db.query(
      `
      UPDATE tracks t SET date_added = a.date_added
      FROM albums a
      WHERE a.friend_id = $1
        AND a.release_id = ANY($2::text[])
        AND a.date_added IS NOT NULL
        AND t.friend_id = a.friend_id
        AND t.release_id = a.release_id
        AND t.date_added IS DISTINCT FROM a.date_added
      `,
      [friendId, releaseIds],
    );

    return {
      albums: albums.rows.map((row) => row.release_id),
      tracks: tracks.rowCount ?? 0,
    };
  }

  async updateAlbumFields(
    client: Queryable,
    params: AlbumTaxonomyOverrides & {
      release_id: string;
      friend_id: number;
      album_rating?: number;
      album_notes?: string;
      purchase_price?: number;
      condition?: string;
      library_identifier?: string | null;
    },
  ): Promise<Album | null> {
    const {
      release_id,
      friend_id,
      album_rating,
      album_notes,
      purchase_price,
      condition,
      library_identifier,
    } = params;

    const updates: string[] = [];
    const values: (string | number | null)[] = [release_id, friend_id];
    let paramIndex = 3;

    if (album_rating !== undefined) {
      updates.push(`album_rating = $${paramIndex}`);
      values.push(album_rating);
      paramIndex += 1;
    }
    if (album_notes !== undefined) {
      updates.push(`album_notes = $${paramIndex}`);
      values.push(album_notes);
      paramIndex += 1;
    }
    if (purchase_price !== undefined) {
      updates.push(`purchase_price = $${paramIndex}`);
      values.push(purchase_price);
      paramIndex += 1;
    }
    if (condition !== undefined) {
      updates.push(`condition = $${paramIndex}`);
      values.push(condition);
      paramIndex += 1;
    }
    if (library_identifier !== undefined) {
      updates.push(
        `library_identifier = CASE WHEN ownership = 'owned' THEN $${paramIndex} ELSE NULL END`,
      );
      values.push(library_identifier);
      paramIndex += 1;
    }

    const taxonomyChanged =
      params.genre_override_ids !== undefined || params.style_override_ids !== undefined;
    if (updates.length === 0 && !taxonomyChanged) return null;
    updates.push("updated_at = current_timestamp");

    const query = `
      UPDATE albums
      SET ${updates.join(", ")}
      WHERE release_id = $1 AND friend_id = $2
      RETURNING *
    `;
    const result = await client.query(query, values);
    if (!result.rows[0]) return null;
    if (taxonomyChanged) await this.replaceTaxonomyOverrides(client, release_id, friend_id, params);
    // Metadata-only saves must also carry the effective values: a rating edit
    // must not seed the client store with the raw source in place of overrides.
    return this.getAlbumWithTaxonomy(client, release_id, friend_id);
  }

  async getAlbumWithTaxonomy(
    client: Queryable,
    releaseId: string,
    friendId: number,
  ): Promise<Album | null> {
    const { rows } = await client.query(
      `SELECT a.*, ${albumTaxonomySelectSql("a")} FROM albums a WHERE release_id = $1 AND friend_id = $2`,
      [releaseId, friendId],
    );
    return (rows[0] as Album | undefined) ?? null;
  }

  /** Caller holds the album row lock (UPDATE/upsert) in this transaction. */
  async replaceTaxonomyOverrides(
    client: Queryable,
    releaseId: string,
    friendId: number,
    overrides: AlbumTaxonomyOverrides,
  ): Promise<void> {
    for (const [kind, field] of [
      ["genres", "genre_override_ids"],
      ["styles", "style_override_ids"],
    ] as const) {
      const ids = overrides[field];
      if (ids === undefined) continue;
      await client.query(
        "DELETE FROM album_taxonomy_overrides WHERE release_id = $1 AND friend_id = $2 AND kind = $3",
        [releaseId, friendId, kind],
      );
      if (ids === null) continue;
      await client.query(
        "INSERT INTO album_taxonomy_overrides (release_id, friend_id, kind) VALUES ($1, $2, $3)",
        [releaseId, friendId, kind],
      );
      if (ids.length === 0) continue;
      await client.query(
        `INSERT INTO album_taxonomy_override_genres (release_id, friend_id, kind, genre_id)
         SELECT $1, $2, $3, id FROM unnest($4::uuid[]) AS id ON CONFLICT DO NOTHING`,
        [releaseId, friendId, kind, ids],
      );
    }
  }

  async getTracksForAlbumWithLibraryIdentifier(
    releaseId: string,
    friendId: number,
  ): Promise<Track[]> {
    const { rows } = await dbQuery<Track>(
      `
      SELECT t.*, a.library_identifier, ${trackGenresSelectSql("t")}
      FROM tracks t
      LEFT JOIN albums a ON t.release_id = a.release_id AND t.friend_id = a.friend_id
      WHERE t.release_id = $1 AND t.friend_id = $2
      `,
      [releaseId, friendId],
    );
    return rows;
  }

  /**
   * Values in column order. No `star_rating`: ratings are per profile
   * (#1283), written to `track_ratings` by the caller.
   */
  async insertTrack(client: Queryable, values: unknown[]): Promise<Track> {
    const result = await client.query(
      `INSERT INTO tracks (
        track_id, friend_id, username, title, artist, album, year,
        styles, genres, duration, duration_seconds, position,
        discogs_url, apple_music_url, youtube_url, soundcloud_url,
        album_thumbnail, local_tags, bpm, key, notes, release_id,
        library_identifier, date_added
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22::text, $23,
        -- A track's date_added is its album's (#847). $22 is cast in both
        -- places, or Postgres deduces two types for it and refuses.
        (SELECT date_added FROM albums WHERE release_id = $22::text AND friend_id = $2)
      )
      RETURNING *`,
      values,
    );
    return result.rows[0] as Track;
  }

  async upsertTrackByTrackIdUsername(client: Queryable, values: unknown[]): Promise<Track> {
    const result = await client.query(
      `INSERT INTO tracks (
        track_id, friend_id, username, title, artist, album, year,
        styles, genres, duration, duration_seconds, position,
        discogs_url, apple_music_url, youtube_url, soundcloud_url,
        album_thumbnail, local_tags, bpm, key, notes, release_id,
        library_identifier, date_added
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22::text, $23,
        -- A track's date_added is its album's (#847). $22 is cast in both
        -- places, or Postgres deduces two types for it and refuses.
        (SELECT date_added FROM albums WHERE release_id = $22::text AND friend_id = $2)
      )
      ON CONFLICT (track_id, username)
      DO UPDATE SET
        title = EXCLUDED.title,
        artist = EXCLUDED.artist,
        album = EXCLUDED.album,
        year = EXCLUDED.year,
        styles = EXCLUDED.styles,
        genres = EXCLUDED.genres,
        duration = EXCLUDED.duration,
        duration_seconds = EXCLUDED.duration_seconds,
        position = EXCLUDED.position,
        apple_music_url = EXCLUDED.apple_music_url,
        youtube_url = EXCLUDED.youtube_url,
        soundcloud_url = EXCLUDED.soundcloud_url,
        album_thumbnail = EXCLUDED.album_thumbnail,
        local_tags = EXCLUDED.local_tags,
        bpm = EXCLUDED.bpm,
        key = EXCLUDED.key,
        notes = EXCLUDED.notes,
        library_identifier = EXCLUDED.library_identifier,
        date_added = COALESCE(tracks.date_added, EXCLUDED.date_added)
      RETURNING *`,
      values,
    );
    return result.rows[0] as Track;
  }

  async getAlbumThumbnail(releaseId: string, friendId: number): Promise<string | null> {
    const { rows } = await dbQuery<{ album_thumbnail: string | null }>(
      "SELECT album_thumbnail FROM albums WHERE release_id = $1 AND friend_id = $2",
      [releaseId, friendId],
    );
    return rows[0]?.album_thumbnail ?? null;
  }

  async listTrackIdsForAlbum(releaseId: string, friendId: number): Promise<string[]> {
    const { rows } = await dbQuery<{ track_id: string }>(
      "SELECT track_id FROM tracks WHERE release_id = $1 AND friend_id = $2",
      [releaseId, friendId],
    );
    return rows.map((row) => row.track_id);
  }

  async deleteTracksByIds(client: Queryable, trackIds: string[], friendId: number): Promise<void> {
    if (trackIds.length === 0) return;
    await client.query("DELETE FROM tracks WHERE track_id = ANY($1) AND friend_id = $2", [
      trackIds,
      friendId,
    ]);
  }

  async getTracksForAlbumDownloadQueue(
    releaseId: string,
    friendId: number,
  ): Promise<
    Array<{
      track_id: string;
      friend_id: number;
      apple_music_url: string | null;
      youtube_url: string | null;
      soundcloud_url: string | null;
      title: string | null;
      artist: string | null;
    }>
  > {
    const { rows } = await dbQuery<{
      track_id: string;
      friend_id: number;
      apple_music_url: string | null;
      youtube_url: string | null;
      soundcloud_url: string | null;
      title: string | null;
      artist: string | null;
    }>(
      `
      SELECT track_id, friend_id, apple_music_url, youtube_url, soundcloud_url, title, artist
      FROM tracks
      WHERE release_id = $1
        AND friend_id = $2
        AND (local_audio_url IS NULL OR local_audio_url = '')
        AND (
          apple_music_url IS NOT NULL OR
          youtube_url IS NOT NULL OR
          soundcloud_url IS NOT NULL
        )
      ORDER BY position
      `,
      [releaseId, friendId],
    );
    return rows;
  }

  async updateAlbumCoverForRelease(
    friendId: number,
    releaseId: string,
    publicUrl: string,
  ): Promise<number> {
    const result = await dbQuery(
      `
      UPDATE tracks
      SET audio_file_album_art_url = $1
      WHERE friend_id = $2
        AND release_id::text = $3::text
      `,
      [publicUrl, friendId, releaseId],
    );
    return result.rowCount || 0;
  }

  async updateAlbumAudioFileAlbumArtUrl(
    releaseId: string,
    friendId: number,
    publicUrl: string,
  ): Promise<void> {
    await dbQuery(
      `UPDATE albums SET audio_file_album_art_url = $1 WHERE release_id = $2 AND friend_id = $3`,
      [publicUrl, releaseId, friendId],
    );
  }

  async getAlbumArtwork(releaseId: string, friendId: number): Promise<AlbumArtworkRow | null> {
    const { rows } = await dbQuery<AlbumArtworkRow>(
      `SELECT ${ALBUM_ARTWORK_COLUMNS} FROM albums WHERE release_id = $1 AND friend_id = $2`,
      [releaseId, friendId],
    );
    return rows[0] ?? null;
  }

  /**
   * Makes `url` the album's displayed cover, on the album and every track on
   * it, and records where it came from. One statement, so the album and its
   * tracks never disagree.
   */
  async setAlbumDisplayArt(
    releaseId: string,
    friendId: number,
    url: string,
    source: AlbumArtSource,
  ): Promise<void> {
    await dbQuery(
      `
      WITH updated_album AS (
        UPDATE albums
        SET audio_file_album_art_url = $1,
            album_art_source = $2,
            updated_at = current_timestamp
        WHERE release_id = $3 AND friend_id = $4
        RETURNING release_id
      )
      UPDATE tracks
      SET audio_file_album_art_url = $1
      WHERE friend_id = $4
        AND release_id::text = $3::text
      `,
      [url, source, releaseId, friendId],
    );
  }

  async setAppleMusicArtUrl(releaseId: string, friendId: number, url: string): Promise<void> {
    await dbQuery(
      `UPDATE albums SET apple_music_art_url = $1 WHERE release_id = $2 AND friend_id = $3`,
      [url, releaseId, friendId],
    );
  }

  async recordArtMatch(
    releaseId: string,
    friendId: number,
    status: AlbumArtMatchStatus,
    distance: number | null,
  ): Promise<void> {
    await dbQuery(
      `
      UPDATE albums
      SET art_match_status = $1,
          art_match_distance = $2,
          art_matched_at = current_timestamp
      WHERE release_id = $3 AND friend_id = $4
      `,
      [status, distance, releaseId, friendId],
    );
  }

  /**
   * Albums the bulk matcher could not settle on its own — the Apple Music art
   * looked different from the Discogs art, or there was no Discogs art to
   * compare with — and that nobody has chosen art for since.
   */
  async listArtworkReview(friendId: number | null, limit: number): Promise<AlbumArtworkRow[]> {
    const params: unknown[] = [limit];
    let friendFilter = "";
    if (friendId !== null) {
      params.push(friendId);
      friendFilter = "AND friend_id = $2";
    }
    const { rows } = await dbQuery<AlbumArtworkRow>(
      `
      SELECT ${ALBUM_ARTWORK_COLUMNS}
      FROM albums
      WHERE art_match_status IN ('mismatch', 'no_reference')
        AND album_art_source IS NULL
        ${friendFilter}
      ORDER BY art_matched_at DESC NULLS LAST, release_id
      LIMIT $1
      `,
      params,
    );
    return rows;
  }

  async getTracksForReleaseWithAudio(
    friendId: number,
    releaseId: string,
  ): Promise<
    Array<{
      track_id: string;
      friend_id: number;
      release_id: string;
      local_audio_url: string | null;
    }>
  > {
    const { rows } = await dbQuery<{
      track_id: string;
      friend_id: number;
      release_id: string;
      local_audio_url: string | null;
    }>(
      `
      SELECT track_id, friend_id, release_id, local_audio_url
      FROM tracks
      WHERE friend_id = $1
        AND release_id::text = $2::text
        AND local_audio_url IS NOT NULL
        AND local_audio_url <> ''
      ORDER BY track_id
      `,
      [friendId, releaseId],
    );
    return rows;
  }

  async listAlbumsWithTrackCountZero(): Promise<AlbumCleanupRow[]> {
    const { rows } = await dbQuery<AlbumCleanupRow>(
      `
      SELECT release_id, friend_id, title, artist, track_count
      FROM albums
      WHERE track_count = 0
      `,
    );
    return rows;
  }

  async listOrphanedAlbums(): Promise<AlbumCleanupRow[]> {
    const { rows } = await dbQuery<AlbumCleanupRow>(
      `
      SELECT a.release_id, a.friend_id, a.title, a.artist, a.track_count
      FROM albums a
      LEFT JOIN tracks t ON a.release_id = t.release_id AND a.friend_id = t.friend_id
      WHERE t.track_id IS NULL
      `,
    );
    return rows;
  }

  async deleteAlbumByReleaseAndFriend(
    client: Queryable,
    releaseId: string,
    friendId: number,
  ): Promise<void> {
    await client.query("DELETE FROM albums WHERE release_id = $1 AND friend_id = $2", [
      releaseId,
      friendId,
    ]);
  }

  /** Collection cleanup: deletes only `owned` albums, never wanted or passed ones (#1384). */
  async deleteAlbumsByFriendAndReleaseIds(friendId: number, releaseIds: string[]): Promise<number> {
    if (releaseIds.length === 0) return 0;
    const result = await dbQuery(
      "DELETE FROM albums WHERE friend_id = $1 AND release_id = ANY($2::text[]) AND ownership = 'owned'",
      [friendId, releaseIds],
    );
    return result.rowCount ?? 0;
  }
}

export const albumRepository = new AlbumRepository();
