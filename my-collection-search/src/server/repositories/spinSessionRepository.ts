import { coverUrlSql } from "@/server/repositories/coverUrlSql";
import type {
  SpinMedium,
  SpinProvenance,
  SpinSelectionMode,
  SpinSelectionType,
} from "@groovenet/contracts";
import { dbQuery } from "@/lib/serverDb";
import type { PoolClient } from "pg";

export type Queryable = Pick<PoolClient, "query">;

export type SpinSessionRow = {
  id: number;
  friend_id: number;
  release_id: string;
  medium: SpinMedium;
  output_name?: string | null;
  selection_mode: SpinSelectionMode;
  played_at: Date | string;
  note: string | null;
  context_type: string | null;
  provenance: SpinProvenance;
  source_id: string | null;
  detection_id: string | null;
  confidence: number | null;
  playlist_id: number | null;
  live_set_performance_id: number | null;
  playlist_played_at: Date | string | null;
  playlist_position: number | null;
  corrected_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

export type SpinSessionSelectionRow = {
  id: number;
  session_id: number;
  ordinal: number;
  selection_type: SpinSelectionType;
  side_key: string | null;
  track_id: string | null;
  friend_id: number | null;
  position_snapshot: string | null;
  created_at: Date | string;
};

export type CreateSpinSessionInput = {
  friend_id: number;
  release_id: string;
  medium?: SpinMedium;
  output_name?: string | null;
  selection_mode: SpinSelectionMode;
  played_at: string | Date;
  note?: string | null;
  context_type?: string | null;
  provenance?: SpinProvenance;
  source_id?: string | null;
  detection_id?: string | null;
  confidence?: number | null;
  playlist_id?: number | null;
  live_set_performance_id?: number | null;
  playlist_played_at?: string | Date | null;
  playlist_position?: number | null;
};

export type CreateSpinSessionSelectionInput = {
  ordinal: number;
  selection_type: SpinSelectionType;
  side_key?: string | null;
  track_id?: string | null;
  friend_id?: number | null;
  position_snapshot?: string | null;
};

// The album a session belongs to, joined for list views. Null when the album
// row is gone (the spin outlives it) — the track event snapshots still name it.
export type SpinSessionAlbumColumns = {
  album_title: string | null;
  album_artist: string | null;
  album_thumbnail: string | null;
};

export type UpdateSpinSessionInput = {
  selection_mode?: SpinSessionRow["selection_mode"];
  played_at?: string | Date;
  note?: string | null;
  context_type?: string | null;
  /** Stamp corrected_at, for an edit to a spin the listener detected. */
  mark_corrected?: boolean;
};

export type ListSpinSessionsFilters = {
  friend_id: number;
  release_id?: string;
  track_id?: string;
  limit?: number;
  offset?: number;
  from?: string | Date;
  to?: string | Date;
  medium?: "vinyl" | "digital";
  /** Sort key of the last row already seen; returns the rows after it. */
  after?: { played_at: string; id: number };
};

/** Rows from `listSessions` carry their exact sort key for the paging cursor. */
export type ListedSpinSessionRow = SpinSessionRow &
  SpinSessionAlbumColumns & { track_event_count: number; played_at_cursor: string };

export class SpinSessionRepository {
  async createSession(client: Queryable, input: CreateSpinSessionInput): Promise<SpinSessionRow> {
    const { rows } = await client.query<SpinSessionRow>(
      `
      INSERT INTO spin_sessions (
        friend_id, release_id, medium, selection_mode, played_at, note, context_type,
        provenance, source_id, detection_id, confidence, playlist_id,
        live_set_performance_id, playlist_played_at, playlist_position, output_name
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      RETURNING *
      `,
      [
        input.friend_id,
        input.release_id,
        input.medium ?? "vinyl",
        input.selection_mode,
        input.played_at,
        input.note ?? null,
        input.context_type ?? null,
        input.provenance ?? "manual",
        input.source_id ?? null,
        input.detection_id ?? null,
        input.confidence ?? null,
        input.playlist_id ?? null,
        input.live_set_performance_id ?? null,
        input.playlist_played_at ?? null,
        input.playlist_position ?? null,
        input.medium === "digital" ? (input.output_name ?? null) : null,
      ],
    );

    return rows[0];
  }

  /** Insert one playlist entry, or return null when this performance was logged already. */
  async createPlaylistSession(
    client: Queryable,
    input: CreateSpinSessionInput & {
      playlist_id: number;
      playlist_played_at: string | Date;
      playlist_position: number;
    },
  ): Promise<SpinSessionRow | null> {
    const { rows } = await client.query<SpinSessionRow>(
      `INSERT INTO spin_sessions (
         friend_id, release_id, medium, selection_mode, played_at, note, context_type,
         provenance, source_id, detection_id, confidence, playlist_id,
         live_set_performance_id, playlist_played_at, playlist_position
       ) VALUES ($1, $2, 'vinyl', 'playlist', $3, NULL, 'playlist',
                 'playlist', NULL, NULL, NULL, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        input.friend_id,
        input.release_id,
        input.played_at,
        input.playlist_id,
        input.live_set_performance_id ?? null,
        input.playlist_played_at,
        input.playlist_position,
      ],
    );
    return rows[0] ?? null;
  }

  async findAutomaticSessionByDetectionId(detectionId: string): Promise<SpinSessionRow | null> {
    const { rows } = await dbQuery<SpinSessionRow>(
      "SELECT * FROM spin_sessions WHERE detection_id = $1",
      [detectionId],
    );
    return rows[0] ?? null;
  }

  async insertSelections(
    client: Queryable,
    sessionId: number,
    selections: CreateSpinSessionSelectionInput[],
  ): Promise<SpinSessionSelectionRow[]> {
    if (selections.length === 0) return [];

    const values: string[] = [];
    const params: Array<number | string | null> = [sessionId];
    let paramIndex = 2;

    for (const selection of selections) {
      values.push(
        `($1, $${paramIndex}, $${paramIndex + 1}, $${paramIndex + 2}, $${paramIndex + 3}, $${paramIndex + 4}, $${paramIndex + 5})`,
      );
      params.push(
        selection.ordinal,
        selection.selection_type,
        selection.side_key ?? null,
        selection.track_id ?? null,
        selection.friend_id ?? null,
        selection.position_snapshot ?? null,
      );
      paramIndex += 6;
    }

    const { rows } = await client.query<SpinSessionSelectionRow>(
      `
      INSERT INTO spin_session_selections (
        session_id, ordinal, selection_type, side_key, track_id, friend_id, position_snapshot
      )
      VALUES ${values.join(", ")}
      RETURNING *
      `,
      params,
    );

    return rows;
  }

  async listSessions(filters: ListSpinSessionsFilters): Promise<ListedSpinSessionRow[]> {
    const whereClauses = ["ss.friend_id = $1"];
    const params: Array<number | string | Date> = [filters.friend_id];

    if (filters.release_id) {
      params.push(filters.release_id);
      whereClauses.push(`ss.release_id = $${params.length}`);
    }
    if (filters.track_id) {
      params.push(filters.track_id);
      whereClauses.push(
        `EXISTS (
          SELECT 1
          FROM track_spin_events tse_filter
          WHERE tse_filter.session_id = ss.id
            AND tse_filter.track_id = $${params.length}
        )`,
      );
    }
    if (filters.from) {
      params.push(filters.from);
      whereClauses.push(`ss.played_at >= $${params.length}`);
    }
    if (filters.to) {
      params.push(filters.to);
      whereClauses.push(`ss.played_at <= $${params.length}`);
    }
    if (filters.medium) {
      params.push(filters.medium);
      whereClauses.push(`ss.medium = $${params.length}`);
    }
    if (filters.after) {
      // Must match the ORDER BY below exactly, or tied rows skip or repeat.
      params.push(filters.after.played_at, filters.after.id);
      whereClauses.push(
        `(ss.played_at, ss.id) < ($${params.length - 1}::timestamptz, $${params.length}::bigint)`,
      );
    }

    params.push(filters.limit ?? 50);
    const limitRef = `$${params.length}`;
    params.push(filters.offset ?? 0);
    const offsetRef = `$${params.length}`;

    const { rows } = await dbQuery<ListedSpinSessionRow>(
      `
      SELECT
        ss.*,
        to_char(ss.played_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS played_at_cursor,
        a.title AS album_title,
        a.artist AS album_artist,
        ${coverUrlSql("a", true)} AS album_thumbnail,
        COUNT(tse.id)::int AS track_event_count
      FROM spin_sessions ss
      LEFT JOIN albums a
        ON a.release_id = ss.release_id AND a.friend_id = ss.friend_id
      LEFT JOIN track_spin_events tse ON tse.session_id = ss.id
      WHERE ${whereClauses.join(" AND ")}
      GROUP BY ss.id, a.release_id, a.friend_id, a.title, a.artist, a.audio_file_album_art_url, a.album_thumbnail
      ORDER BY ss.played_at DESC, ss.id DESC
      LIMIT ${limitRef}
      OFFSET ${offsetRef}
      `,
      params,
    );

    return rows;
  }

  async listSelectionsBySessionIds(sessionIds: number[]): Promise<SpinSessionSelectionRow[]> {
    if (sessionIds.length === 0) return [];

    const { rows } = await dbQuery<SpinSessionSelectionRow>(
      `
      SELECT *
      FROM spin_session_selections
      WHERE session_id = ANY($1::int[])
      ORDER BY session_id ASC, ordinal ASC, id ASC
      `,
      [sessionIds],
    );

    return rows;
  }

  /** The friend's session, locked for the rest of the transaction; null if not theirs. */
  async findSessionForUpdate(
    client: Queryable,
    sessionId: number,
    friendId: number,
  ): Promise<SpinSessionRow | null> {
    const { rows } = await client.query<SpinSessionRow>(
      "SELECT * FROM spin_sessions WHERE id = $1 AND friend_id = $2 FOR UPDATE",
      [sessionId, friendId],
    );
    return rows[0] ?? null;
  }

  async updateSession(
    client: Queryable,
    sessionId: number,
    input: UpdateSpinSessionInput,
  ): Promise<SpinSessionRow> {
    const assignments = ["updated_at = NOW()"];
    const params: Array<number | string | Date | null> = [sessionId];
    const set = (column: string, value: string | Date | null) => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };

    if (input.selection_mode !== undefined) set("selection_mode", input.selection_mode);
    if (input.played_at !== undefined) set("played_at", input.played_at);
    if (input.note !== undefined) set("note", input.note);
    if (input.context_type !== undefined) set("context_type", input.context_type);
    if (input.mark_corrected) assignments.push("corrected_at = NOW()");

    const { rows } = await client.query<SpinSessionRow>(
      `UPDATE spin_sessions SET ${assignments.join(", ")} WHERE id = $1 RETURNING *`,
      params,
    );
    return rows[0];
  }

  async deleteSelections(client: Queryable, sessionId: number): Promise<void> {
    await client.query("DELETE FROM spin_session_selections WHERE session_id = $1", [sessionId]);
  }

  async deleteSession(
    client: Queryable,
    sessionId: number,
    friendId: number,
  ): Promise<SpinSessionRow | null> {
    const { rows } = await client.query<SpinSessionRow>(
      `
      DELETE FROM spin_sessions
      WHERE id = $1 AND friend_id = $2
      RETURNING *
      `,
      [sessionId, friendId],
    );

    return rows[0] ?? null;
  }

  /** Every spin of a record, summarised: how many, and when it was first and last played. */
  async summarizeForAlbum(friendId: number, releaseId: string): Promise<SpinSummaryRow> {
    const { rows } = await dbQuery<SpinSummaryRow>(
      `SELECT COUNT(*)::int AS count,
              MIN(played_at) AS first_played_at,
              MAX(played_at) AS last_played_at
       FROM spin_sessions
       WHERE friend_id = $1 AND release_id = $2`,
      [friendId, releaseId],
    );
    return rows[0];
  }
}

export type SpinSummaryRow = {
  count: number;
  first_played_at: Date | string | null;
  last_played_at: Date | string | null;
};

export const spinSessionRepository = new SpinSessionRepository();
