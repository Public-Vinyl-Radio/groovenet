/**
 * Wanted-album promotions (#1387, epic #1383): finding them after an import,
 * reading them, and the move itself. The table inventory, with what happens to
 * each table's rows, is on the issue and in the PR; `movePromotion` is that
 * inventory as SQL, run inside the caller's transaction.
 *
 * W is the wanted album and its tracks, O the owned pressing and its tracks;
 * both are in one library. Only mapped pairs move. Audio files are never
 * renamed or deleted: only the pointers move.
 */
import type { PoolClient } from "pg";
import type { AlbumPromotionResult, AlbumPromotionStatus } from "@groovenet/contracts";
import { dbQuery } from "@/lib/serverDb";
import { coverUrlSql } from "@/server/repositories/coverUrlSql";

type Queryable = Pick<PoolClient, "query">;

/** Outside a transaction: the pool. */
const pool = { query: dbQuery } as unknown as Queryable;

export type PromotionAlbumJson = {
  release_id: string;
  title: string | null;
  artist: string | null;
  year: string | null;
  label: string | null;
  country: string | null;
  format: string | null;
  cover_url: string | null;
  ownership: "owned" | "wanted" | "passed" | null;
};

export type AlbumPromotionRow = {
  id: number;
  friend_id: number;
  master_id: string;
  status: AlbumPromotionStatus;
  created_at: Date | string;
  decided_at: Date | string | null;
  wanted_release_id: string;
  owned_release_id: string;
  result: AlbumPromotionResult | null;
  wanted_album: PromotionAlbumJson | null;
  wanted: PromotionAlbumJson;
  owned: PromotionAlbumJson;
};

export type PromotionTrackRow = {
  track_id: string;
  position: string | null;
  title: string;
  has_audio: boolean;
};

export type MoveInput = {
  friendId: number;
  wantedReleaseId: string;
  ownedReleaseId: string;
  pairs: Array<{ from: string; to: string }>;
};

/** The columns that describe the audio file: they move together, or not at all. */
export const AUDIO_COLUMNS = [
  "local_audio_url",
  "audio_source",
  "audio_codec",
  "audio_container",
  "audio_sample_rate",
  "audio_bit_depth",
  "audio_bitrate",
  "audio_channels",
  "audio_size_bytes",
  "audio_lossless",
  "audio_probed_at",
  "audio_file_album_art_url",
  "audio_file_genre",
  "embedded_tags_read_at",
  "bpm",
  "bpm_confidence",
  "key",
  "key_confidence",
  "scale",
  "danceability",
  "mood_happy",
  "mood_sad",
  "mood_relaxed",
  "mood_aggressive",
] as const;

/** Links: O's value when set, else W's. */
export const LINK_COLUMNS = [
  "apple_music_url",
  "apple_music_persistent_id",
  "youtube_url",
  "soundcloud_url",
  "spotify_url",
  "isrc",
] as const;

const albumJson = (alias: string, releaseColumn: string) => `json_build_object(
    'release_id', p.${releaseColumn},
    'title', ${alias}.title,
    'artist', ${alias}.artist,
    'year', NULLIF(${alias}.year, '0'),
    'label', ${alias}.label,
    'country', ${alias}.country,
    'format', ${alias}.format,
    'cover_url', ${coverUrlSql(alias, true)},
    'ownership', ${alias}.ownership)`;

const SELECT_PROMOTION = `
  SELECT p.id, p.friend_id, p.master_id, p.status, p.created_at, p.decided_at,
         p.wanted_release_id, p.owned_release_id, p.result, p.wanted_album,
         ${albumJson("w", "wanted_release_id")} AS wanted,
         ${albumJson("o", "owned_release_id")} AS owned
    FROM album_promotions p
    LEFT JOIN albums w ON w.friend_id = p.friend_id AND w.release_id = p.wanted_release_id
    LEFT JOIN albums o ON o.friend_id = p.friend_id AND o.release_id = p.owned_release_id`;

/** Joined into a text: W's and O's note both kept when they differ. */
const mergeText = (column: string, joiner: string) =>
  `CASE WHEN COALESCE(btrim(o.${column}), '') = '' THEN w.${column}
        WHEN COALESCE(btrim(w.${column}), '') = '' OR o.${column} = w.${column} THEN o.${column}
        ELSE o.${column} || ${joiner} || w.${column} END`;

const hasText = (expr: string) => `COALESCE(btrim(${expr}), '') <> ''`;

export class AlbumPromotionRepository {
  /**
   * Record a pending promotion for every owned album that shares a Discogs
   * master with a wanted album in the same library and isn't the same release.
   * A pair already recorded, whatever its status, is left alone, so a kept or
   * promoted pair never comes back. Returns how many are new.
   */
  async detectPending(db: Queryable, friendId: number): Promise<number> {
    const { rowCount } = await db.query(
      `INSERT INTO album_promotions (friend_id, wanted_release_id, owned_release_id, master_id)
       SELECT w.friend_id, w.release_id, o.release_id, wf.master_id
         FROM albums w
         JOIN album_release_facts wf ON wf.album_id = w.id
         JOIN album_release_facts ofacts ON ofacts.master_id = wf.master_id
         JOIN albums o ON o.id = ofacts.album_id AND o.friend_id = w.friend_id
        WHERE w.friend_id = $1
          AND w.ownership = 'wanted'
          AND o.ownership = 'owned'
          AND o.release_id <> w.release_id
          AND wf.master_id IS NOT NULL
       ON CONFLICT (friend_id, wanted_release_id, owned_release_id) DO NOTHING`,
      [friendId],
    );
    return rowCount ?? 0;
  }

  /**
   * Promotions by status. Pending ones are listed only while they can still be
   * acted on: the wanted album still wanted and the owned one still owned.
   */
  async list(filter: {
    friendId?: number;
    releaseId?: string;
    status: AlbumPromotionStatus;
  }): Promise<AlbumPromotionRow[]> {
    const { rows } = await dbQuery<AlbumPromotionRow>(
      `${SELECT_PROMOTION}
        WHERE p.status = $1
          AND ($2::int IS NULL OR p.friend_id = $2)
          AND ($3::text IS NULL OR p.wanted_release_id = $3 OR p.owned_release_id = $3)
          AND (p.status <> 'pending' OR (w.ownership = 'wanted' AND o.ownership = 'owned'))
        ORDER BY p.created_at DESC, p.id DESC`,
      [filter.status, filter.friendId ?? null, filter.releaseId ?? null],
    );
    return rows;
  }

  async get(id: number, db: Queryable = pool): Promise<AlbumPromotionRow | null> {
    const { rows } = await db.query<AlbumPromotionRow>(`${SELECT_PROMOTION} WHERE p.id = $1`, [id]);
    return rows[0] ?? null;
  }

  /** Lock the promotion row for the rest of the transaction; its status as it is now. */
  async lock(db: Queryable, id: number): Promise<AlbumPromotionStatus | null> {
    const { rows } = await db.query<{ status: AlbumPromotionStatus }>(
      `SELECT status FROM album_promotions WHERE id = $1 FOR UPDATE`,
      [id],
    );
    return rows[0]?.status ?? null;
  }

  /** An album's live tracks in album order, for the mapping. */
  async listTracks(
    friendId: number,
    releaseId: string,
    db: Queryable = pool,
  ): Promise<PromotionTrackRow[]> {
    const { rows } = await db.query<PromotionTrackRow>(
      `SELECT track_id, position, COALESCE(title, '') AS title,
              (NULLIF(btrim(local_audio_url), '') IS NOT NULL) AS has_audio
         FROM tracks
        WHERE friend_id = $1 AND release_id = $2 AND deleted_at IS NULL
        ORDER BY id`,
      [friendId, releaseId],
    );
    return rows;
  }

  /** pending → kept. False when it is not pending (kept already, or promoted). */
  async keep(id: number): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `UPDATE album_promotions SET status = 'kept', decided_at = now()
        WHERE id = $1 AND status = 'pending'`,
      [id],
    );
    return (rowCount ?? 0) > 0;
  }

  async markPromoted(
    db: Queryable,
    id: number,
    pairs: Array<{ from: string; to: string }>,
    result: AlbumPromotionResult,
    wantedAlbum: PromotionAlbumJson,
  ): Promise<void> {
    await db.query(
      `UPDATE album_promotions
          SET status = 'promoted', decided_at = now(), pairs = $2::jsonb, result = $3::jsonb,
              wanted_album = $4::jsonb
        WHERE id = $1`,
      [id, JSON.stringify(pairs), JSON.stringify(result), JSON.stringify(wantedAlbum)],
    );
  }

  /**
   * The move, in the caller's transaction. Every statement is scoped to the
   * library and to the mapped pairs (or to W's release for album rows).
   */
  async movePromotion(db: Queryable, input: MoveInput): Promise<AlbumPromotionResult> {
    const { friendId, wantedReleaseId: w, ownedReleaseId: o } = input;
    const moved: Record<string, number> = {};
    const run = async (name: string | null, sql: string, params: unknown[] = [friendId]) => {
      const { rowCount } = await db.query(sql, params);
      if (name) moved[name] = (moved[name] ?? 0) + (rowCount ?? 0);
      return rowCount ?? 0;
    };

    await db.query(
      `CREATE TEMP TABLE promotion_pairs (
         from_id text PRIMARY KEY,
         to_id text NOT NULL UNIQUE,
         audio_moves boolean NOT NULL DEFAULT false
       ) ON COMMIT DROP`,
    );
    await db.query(
      `INSERT INTO promotion_pairs (from_id, to_id)
       SELECT * FROM unnest($1::text[], $2::text[])`,
      [input.pairs.map((p) => p.from), input.pairs.map((p) => p.to)],
    );
    // The audio moves only to a track with none of its own.
    await db.query(
      `UPDATE promotion_pairs p SET audio_moves = true
         FROM tracks wt, tracks ot
        WHERE wt.friend_id = $1 AND wt.track_id = p.from_id AND wt.release_id = $2
          AND ot.friend_id = $1 AND ot.track_id = p.to_id AND ot.release_id = $3
          AND NULLIF(btrim(wt.local_audio_url), '') IS NOT NULL
          AND NULLIF(btrim(ot.local_audio_url), '') IS NULL`,
      [friendId, w, o],
    );

    // tracks: the audio group, then W's copy cleared.
    await run(
      "tracks.audio",
      `UPDATE tracks o SET ${AUDIO_COLUMNS.map((c) => `${c} = w.${c}`).join(", ")}
         FROM promotion_pairs p, tracks w
        WHERE p.audio_moves
          AND o.friend_id = $1 AND o.track_id = p.to_id
          AND w.friend_id = $1 AND w.track_id = p.from_id`,
    );
    await run(
      null,
      `UPDATE tracks w SET ${AUDIO_COLUMNS.map((c) => `${c} = NULL`).join(", ")}
         FROM promotion_pairs p
        WHERE p.audio_moves AND w.friend_id = $1 AND w.track_id = p.from_id`,
    );

    // tracks: the owner's fields, merged; W's cleared.
    await run(
      "tracks.fields",
      `UPDATE tracks o SET
          notes = ${mergeText("notes", "E'\\n\\n'")},
          local_tags = ${mergeText("local_tags", "', '")},
          descriptors = ARRAY(SELECT DISTINCT d FROM unnest(o.descriptors || w.descriptors) AS d ORDER BY d),
          ${LINK_COLUMNS.map((c) => `${c} = COALESCE(NULLIF(btrim(o.${c}), ''), w.${c})`).join(",\n          ")}
         FROM promotion_pairs p, tracks w
        WHERE o.friend_id = $1 AND o.track_id = p.to_id
          AND w.friend_id = $1 AND w.track_id = p.from_id
          AND (${hasText("w.notes")} OR ${hasText("w.local_tags")}
               OR cardinality(w.descriptors) > 0
               OR ${LINK_COLUMNS.map((c) => hasText(`w.${c}`)).join(" OR ")})`,
    );
    await run(
      null,
      `UPDATE tracks w SET notes = '', local_tags = NULL, descriptors = '{}',
          ${LINK_COLUMNS.map((c) => `${c} = NULL`).join(", ")}
         FROM promotion_pairs p
        WHERE w.friend_id = $1 AND w.track_id = p.from_id`,
    );

    // Rows that belong to the audio file: moved with it, dropped on a clash.
    const withAudio: Array<[string, string, string]> = [
      ["track_audio_files", "x.filename = f.filename", "TRUE"],
      [
        "track_fingerprints",
        "x.fingerprint_type = f.fingerprint_type AND x.fingerprint_version = f.fingerprint_version",
        "TRUE",
      ],
      [
        "track_embeddings",
        "x.embedding_type = f.embedding_type AND x.model = f.model AND x.template_version IS NOT DISTINCT FROM f.template_version",
        "f.embedding_type = 'audio_vibe'",
      ],
    ];
    for (const [table, clash, scope] of withAudio) {
      await run(
        table,
        `UPDATE ${table} f SET track_id = p.to_id
           FROM promotion_pairs p
          WHERE p.audio_moves AND f.friend_id = $1 AND f.track_id = p.from_id AND ${scope}
            AND NOT EXISTS (SELECT 1 FROM ${table} x
                             WHERE x.friend_id = $1 AND x.track_id = p.to_id AND ${clash})`,
      );
      await run(
        null,
        `DELETE FROM ${table} f USING promotion_pairs p
          WHERE p.audio_moves AND f.friend_id = $1 AND f.track_id = p.from_id AND ${scope}`,
      );
    }

    // Merged: O's row wins where it has one; W's rows never stay.
    await run(
      "track_ratings",
      `UPDATE track_ratings r SET track_id = p.to_id
         FROM promotion_pairs p
        WHERE r.friend_id = $1 AND r.track_id = p.from_id
          AND NOT EXISTS (SELECT 1 FROM track_ratings x
                           WHERE x.friend_id = $1 AND x.track_id = p.to_id AND x.user_id = r.user_id)`,
    );
    await run(
      null,
      `DELETE FROM track_ratings r USING promotion_pairs p
        WHERE r.friend_id = $1 AND r.track_id = p.from_id`,
    );
    await run(
      "track_lyrics",
      `UPDATE track_lyrics l SET track_id = p.to_id
         FROM promotion_pairs p
        WHERE l.friend_id = $1 AND l.track_id = p.from_id
          AND NOT EXISTS (SELECT 1 FROM track_lyrics x WHERE x.friend_id = $1 AND x.track_id = p.to_id)`,
    );
    await run(
      null,
      `DELETE FROM track_lyrics l USING promotion_pairs p
        WHERE l.friend_id = $1 AND l.track_id = p.from_id`,
    );
    await run(
      "track_genres",
      `INSERT INTO track_genres (track_id, friend_id, genre_id, source, created_at)
       SELECT p.to_id, g.friend_id, g.genre_id, g.source, g.created_at
         FROM track_genres g JOIN promotion_pairs p ON p.from_id = g.track_id
        WHERE g.friend_id = $1
       ON CONFLICT (track_id, friend_id, genre_id) DO NOTHING`,
    );
    await run(
      null,
      `DELETE FROM track_genres g USING promotion_pairs p
        WHERE g.friend_id = $1 AND g.track_id = p.from_id`,
    );

    // Playlists: W's entry is dropped where the playlist already holds O.
    await run(
      null,
      `DELETE FROM playlist_tracks pt USING promotion_pairs p
        WHERE pt.friend_id = $1 AND pt.track_id = p.from_id
          AND EXISTS (SELECT 1 FROM playlist_tracks x
                       WHERE x.playlist_id = pt.playlist_id AND x.friend_id = $1 AND x.track_id = p.to_id)`,
    );
    await run(
      "playlist_tracks",
      `UPDATE playlist_tracks pt SET track_id = p.to_id
         FROM promotion_pairs p
        WHERE pt.friend_id = $1 AND pt.track_id = p.from_id`,
    );

    // Listening history follows the record.
    for (const table of ["play_detections", "spin_session_selections"]) {
      await run(
        table,
        `UPDATE ${table} x SET track_id = p.to_id
           FROM promotion_pairs p
          WHERE x.friend_id = $1 AND x.track_id = p.from_id`,
      );
    }
    for (const table of ["track_spin_events", "server_player_plays"]) {
      await run(
        table,
        `UPDATE ${table} x SET track_id = p.to_id, release_id = $2
           FROM promotion_pairs p
          WHERE x.friend_id = $1 AND x.track_id = p.from_id`,
        [friendId, o],
      );
    }
    await run(
      "spin_sessions",
      `UPDATE spin_sessions SET release_id = $3 WHERE friend_id = $1 AND release_id = $2`,
      [friendId, w, o],
    );

    // The album: notes and rating merged, overrides moved per kind, prices dropped.
    await run(
      "albums.fields",
      `UPDATE albums o SET
          album_notes = ${mergeText("album_notes", "E'\\n\\n'")},
          album_rating = CASE WHEN COALESCE(o.album_rating, 0) > 0 THEN o.album_rating ELSE w.album_rating END,
          updated_at = now()
         FROM albums w
        WHERE o.friend_id = $1 AND o.release_id = $3 AND w.friend_id = $1 AND w.release_id = $2
          AND (${hasText("w.album_notes")} OR COALESCE(w.album_rating, 0) > 0)`,
      [friendId, w, o],
    );
    await run(
      null,
      `UPDATE albums SET album_notes = '', album_rating = 0 WHERE friend_id = $1 AND release_id = $2`,
      [friendId, w],
    );
    const { rows: kinds } = await db.query<{ kind: string }>(
      `INSERT INTO album_taxonomy_overrides (release_id, friend_id, kind, updated_at)
       SELECT $3, friend_id, kind, updated_at FROM album_taxonomy_overrides
        WHERE friend_id = $1 AND release_id = $2
       ON CONFLICT (release_id, friend_id, kind) DO NOTHING
       RETURNING kind`,
      [friendId, w, o],
    );
    moved.album_taxonomy_overrides = kinds.length;
    await run(
      "album_taxonomy_override_genres",
      `UPDATE album_taxonomy_override_genres SET release_id = $3
        WHERE friend_id = $1 AND release_id = $2 AND kind = ANY($4::text[])`,
      [friendId, w, o, kinds.map((k) => k.kind)],
    );
    await run(
      null,
      `DELETE FROM album_taxonomy_overrides WHERE friend_id = $1 AND release_id = $2`,
      [friendId, w],
    );
    await run(null, `DELETE FROM album_market WHERE friend_id = $1 AND release_id = $2`, [
      friendId,
      w,
    ]);
    // The Bandcamp lookup and the URLs rejected for the wanted record go with its prices (#1397).
    await run(null, `DELETE FROM album_bandcamp WHERE friend_id = $1 AND release_id = $2`, [
      friendId,
      w,
    ]);
    await run(
      null,
      `DELETE FROM album_bandcamp_rejections WHERE friend_id = $1 AND release_id = $2`,
      [friendId, w],
    );

    // Removed when nothing of the owner's is left on W; passed otherwise.
    const { rows: left } = await db.query<{ has_leftovers: boolean }>(
      `WITH wt AS (SELECT track_id FROM tracks WHERE friend_id = $1 AND release_id = $2)
       SELECT EXISTS (SELECT 1 FROM tracks t WHERE t.friend_id = $1 AND t.release_id = $2
                        AND (${hasText("t.local_audio_url")} OR ${hasText("t.notes")}
                             OR ${hasText("t.local_tags")}))
           OR EXISTS (SELECT 1 FROM track_audio_files x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM track_fingerprints x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM track_embeddings x JOIN wt USING (track_id)
                       WHERE x.friend_id = $1 AND x.embedding_type = 'audio_vibe')
           OR EXISTS (SELECT 1 FROM track_ratings x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM track_genres x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM track_lyrics x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM playlist_tracks x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM play_detections x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM spin_session_selections x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM track_spin_events x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM server_player_plays x JOIN wt USING (track_id) WHERE x.friend_id = $1)
           OR EXISTS (SELECT 1 FROM record_copies WHERE friend_id = $1 AND release_id = $2)
         AS has_leftovers`,
      [friendId, w],
    );

    let wantedAlbum: AlbumPromotionResult["wanted_album"];
    if (left[0]?.has_leftovers) {
      wantedAlbum = "passed";
      await run(
        null,
        `UPDATE albums SET ownership = 'passed', passed_at = now()
          WHERE friend_id = $1 AND release_id = $2`,
        [friendId, w],
      );
    } else {
      wantedAlbum = "removed";
      await run(
        null,
        `DELETE FROM track_embeddings
          WHERE friend_id = $1
            AND track_id IN (SELECT track_id FROM tracks WHERE friend_id = $1 AND release_id = $2)`,
        [friendId, w],
      );
      await run(null, `DELETE FROM tracks WHERE friend_id = $1 AND release_id = $2`, [friendId, w]);
      await run(null, `DELETE FROM albums WHERE friend_id = $1 AND release_id = $2`, [friendId, w]);
    }

    return { wanted_album: wantedAlbum, pairs: input.pairs.length, moved };
  }
}

export const albumPromotionRepository = new AlbumPromotionRepository();
