import { dbQuery, withDbTransaction } from "@/lib/serverDb";

/**
 * APNs tokens for the iOS lock-screen session of house players (#1550), and the
 * lease that picks the one app process sending pushes. Tokens are credentials
 * for a device: callers never log them.
 */
export type NowPlayingTokenKind = "start" | "session";

export type NowPlayingTokenInput = {
  apiTokenId: string;
  userId: string;
  kind: NowPlayingTokenKind;
  token: string;
  playerId: string | null;
  sessionId: string | null;
  serverUrl: string;
  /** The APNs host the token belongs to; null when unknown (#1610). */
  environment?: TokenEnvironment | null;
};

export type TokenEnvironment = "sandbox" | "production";

export type NowPlayingTokenRow = {
  id: string;
  api_token_id: string;
  kind: NowPlayingTokenKind;
  token: string;
  player_id: string | null;
  session_id: string | null;
  server_url: string;
  environment: TokenEnvironment | null;
};

export type NowPlayingTokenFilter = {
  token?: string;
  kind?: NowPlayingTokenKind;
  playerId?: string;
};

const COLUMNS =
  "t.id, t.api_token_id, t.kind, t.token, t.player_id, t.session_id, t.server_url, t.environment";
// A revoked household token takes its device's push tokens with it.
const LIVE_DEVICE = "JOIN api_tokens a ON a.id = t.api_token_id AND a.revoked_at IS NULL";

export const nowPlayingPushRepository = {
  /**
   * Stores a token in its slot (device, kind, session), idempotently. The
   * extension reports the same token several times; `changed` is false then,
   * and for a token already stored exactly so. A token moving slot leaves the
   * old one; a new token in a slot replaces the old token.
   */
  async register(input: NowPlayingTokenInput): Promise<{ changed: boolean }> {
    return withDbTransaction(async (client) => {
      const same = await client.query(
        `SELECT 1 FROM now_playing_push_tokens
          WHERE token = $1 AND api_token_id = $2 AND user_id = $3 AND kind = $4
            AND player_id IS NOT DISTINCT FROM $5 AND session_id IS NOT DISTINCT FROM $6
            AND server_url = $7 AND ended_at IS NULL
            AND ($8::text IS NULL OR environment IS NOT DISTINCT FROM $8)`,
        [
          input.token,
          input.apiTokenId,
          input.userId,
          input.kind,
          input.playerId,
          input.sessionId,
          input.serverUrl,
          input.environment ?? null,
        ],
      );
      if (same.rowCount) return { changed: false };
      await client.query(
        `DELETE FROM now_playing_push_tokens
          WHERE token = $1
            AND (api_token_id <> $2 OR kind <> $3 OR COALESCE(session_id, '') <> COALESCE($4, ''))`,
        [input.token, input.apiTokenId, input.kind, input.sessionId],
      );
      await client.query(
        `INSERT INTO now_playing_push_tokens
           (api_token_id, user_id, kind, token, player_id, session_id, server_url, environment)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (api_token_id, kind, (COALESCE(session_id, ''))) DO UPDATE
           SET token = EXCLUDED.token, user_id = EXCLUDED.user_id,
               player_id = EXCLUDED.player_id, server_url = EXCLUDED.server_url,
               updated_at = now(), ended_at = NULL,
               environment = CASE
                 WHEN EXCLUDED.token = now_playing_push_tokens.token
                   THEN COALESCE(EXCLUDED.environment, now_playing_push_tokens.environment)
                 ELSE EXCLUDED.environment END`,
        [
          input.apiTokenId,
          input.userId,
          input.kind,
          input.token,
          input.playerId,
          input.sessionId,
          input.serverUrl,
          input.environment ?? null,
        ],
      );
      return { changed: true };
    });
  },

  /** Deletes one device's tokens matching every given filter; all of them with none. */
  async remove(apiTokenId: string, filter: NowPlayingTokenFilter = {}): Promise<number> {
    const result = await dbQuery(
      `DELETE FROM now_playing_push_tokens
        WHERE api_token_id = $1
          AND ($2::text IS NULL OR token = $2)
          AND ($3::text IS NULL OR kind = $3)
          AND ($4::text IS NULL OR player_id = $4)`,
      [apiTokenId, filter.token ?? null, filter.kind ?? null, filter.playerId ?? null],
    );
    return result.rowCount ?? 0;
  },

  /** A token APNs rejected for good. */
  async drop(token: string): Promise<void> {
    await dbQuery("DELETE FROM now_playing_push_tokens WHERE token = $1", [token]);
  },

  /** Remembers which host accepted a token whose environment was unknown (#1610). */
  async setEnvironment(token: string, environment: TokenEnvironment): Promise<void> {
    await dbQuery("UPDATE now_playing_push_tokens SET environment = $2 WHERE token = $1", [
      token,
      environment,
    ]);
  },

  /** Update tokens of the open sessions for one player. */
  async liveSessions(playerId: string): Promise<NowPlayingTokenRow[]> {
    const { rows } = await dbQuery<NowPlayingTokenRow>(
      `SELECT ${COLUMNS} FROM now_playing_push_tokens t ${LIVE_DEVICE}
        WHERE t.kind = 'session' AND t.player_id = $1 AND t.ended_at IS NULL`,
      [playerId],
    );
    return rows;
  },

  async startTokens(): Promise<NowPlayingTokenRow[]> {
    const { rows } = await dbQuery<NowPlayingTokenRow>(
      `SELECT ${COLUMNS} FROM now_playing_push_tokens t ${LIVE_DEVICE} WHERE t.kind = 'start'`,
    );
    return rows;
  },

  /** Marks the player's open sessions ended, after their `end` push went out. */
  async endSessions(playerId: string): Promise<void> {
    await dbQuery(
      `UPDATE now_playing_push_tokens SET ended_at = now()
        WHERE kind = 'session' AND player_id = $1 AND ended_at IS NULL`,
      [playerId],
    );
  },

  /**
   * Takes or renews the sender lease for `owner`. True while `owner` holds it:
   * another process gets it only once it ran out.
   */
  async acquireLease(owner: string, seconds: number): Promise<boolean> {
    const { rows } = await dbQuery<{ owner: string }>(
      `INSERT INTO now_playing_push_lease (id, owner, expires_at)
       VALUES (1, $1, now() + make_interval(secs => $2))
       ON CONFLICT (id) DO UPDATE
         SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
         WHERE now_playing_push_lease.owner = EXCLUDED.owner
            OR now_playing_push_lease.expires_at <= now()
       RETURNING owner`,
      [owner, seconds],
    );
    return rows[0]?.owner === owner;
  },

  /** Hands the lease back on shutdown, so the other colour takes over at once. */
  async releaseLease(owner: string): Promise<void> {
    await dbQuery("DELETE FROM now_playing_push_lease WHERE owner = $1", [owner]);
  },
};
