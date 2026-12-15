import { Pool, type PoolClient } from "pg";
import {
  serverPlayerSchema,
  type CreateServerPlayer,
  type PlayerTrackRef,
  type ServerPlayer,
  type ServerPlayerState,
} from "@groovenet/contracts";
import type { Track } from "@groovenet/client";

export class ServerPlayerError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}
export interface ServerPlay {
  entryId: string;
  playerId: string;
  trackId: string;
  friendId: number;
  releaseId: string;
  startedAt: Date;
  outputName: string | null;
}
export interface PlayerStore {
  list(): Promise<ServerPlayer[]>;
  create(input: CreateServerPlayer, state: ServerPlayerState): Promise<ServerPlayer>;
  save(player: ServerPlayer, expectedRevision: number): Promise<ServerPlayer>;
  checkpoint(player: ServerPlayer): Promise<void>;
  resolve(ref: PlayerTrackRef): Promise<Track | null>;
  queuePlay(play: ServerPlay): Promise<void>;
  pendingPlays(): Promise<ServerPlay[]>;
  markPlayLogged(entryId: string): Promise<void>;
  /** A deploy asked this worker to hand its engines over rather than stop them (#1513). */
  handoffRequested(): Promise<boolean>;
  /** The engines were left playing; the next worker may adopt them. */
  markHandedOff(): Promise<void>;
  /** True once, for the first worker to start after a completed handoff. */
  takeHandoff(): Promise<boolean>;
}

/** A request or hand-off older than this is a leftover, not a deploy in progress. */
const HANDOFF_TTL = "15 minutes";

/** Only the elected worker writes this table; every command also uses CAS. */
export class PostgresPlayerStore implements PlayerStore {
  private lease?: PoolClient;
  private onLost?: () => void;
  constructor(readonly pool: Pool) {}

  async acquire(onLost: () => void): Promise<void> {
    const client = await this.pool.connect();
    try {
      const result = await client.query("SELECT pg_try_advisory_lock(693, 1) AS acquired");
      if (!result.rows[0]?.acquired)
        throw new ServerPlayerError(
          "WORKER_ALREADY_RUNNING",
          "Another player worker owns the engine lifecycles",
          503,
        );
      this.lease = client;
      this.onLost = onLost;
      this.pool.on("error", onLost);
      client.once("error", onLost);
      client.once("end", onLost);
    } catch (error) {
      client.release();
      throw error;
    }
  }

  async heartbeat(): Promise<void> {
    if (!this.lease)
      throw new ServerPlayerError("WORKER_UNAVAILABLE", "Player worker has no database lease", 503);
    await this.lease.query("SELECT 1");
  }

  async release(): Promise<void> {
    const lease = this.lease;
    this.lease = undefined;
    try {
      if (lease) {
        try {
          await lease.query("SELECT pg_advisory_unlock(693, 1)");
        } finally {
          lease.release();
        }
      }
    } finally {
      if (this.onLost) {
        this.pool.off("error", this.onLost);
        lease?.off("error", this.onLost);
        lease?.off("end", this.onLost);
        this.onLost = undefined;
      }
      await this.pool.end();
    }
  }

  private row(row: Record<string, unknown>): ServerPlayer {
    return serverPlayerSchema.parse({
      id: row.id,
      name: row.name,
      engine_id: row.engine_id,
      availability_policy: row.availability_policy,
      revision: Number(row.revision),
      assigned_output: row.assigned_output,
      state: row.state,
    });
  }

  async list(): Promise<ServerPlayer[]> {
    const result = await this.pool.query("SELECT * FROM server_players ORDER BY id");
    return result.rows.map((row) => this.row(row));
  }

  async create(input: CreateServerPlayer, state: ServerPlayerState): Promise<ServerPlayer> {
    try {
      const result = await this.pool.query(
        "INSERT INTO server_players(id, name, engine_id, state) VALUES ($1, $2, $3, $4::jsonb) RETURNING *",
        [input.id, input.name, input.engine_id, JSON.stringify(state)],
      );
      return this.row(result.rows[0]);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  async save(player: ServerPlayer, expectedRevision: number): Promise<ServerPlayer> {
    try {
      const result = await this.pool.query(
        `UPDATE server_players SET name=$2, assigned_output=$3, state=$4::jsonb, availability_policy=$5, revision=revision+1, updated_at=now() WHERE id=$1 AND revision=$6 RETURNING *`,
        [
          player.id,
          player.name,
          player.assigned_output,
          JSON.stringify(player.state),
          player.availability_policy,
          expectedRevision,
        ],
      );
      if (!result.rows[0])
        throw new ServerPlayerError(
          "REVISION_CONFLICT",
          "Player changed; refresh its state before retrying",
        );
      return this.row(result.rows[0]);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  async checkpoint(player: ServerPlayer): Promise<void> {
    // Do not bump the edit revision for elapsed-time updates. CAS prevents a
    // delayed checkpoint from overwriting a newer command or queue transition.
    await this.pool.query(
      "UPDATE server_players SET state=$2::jsonb, updated_at=now() WHERE id=$1 AND revision=$3",
      [player.id, JSON.stringify(player.state), player.revision],
    );
  }

  async resolve(ref: PlayerTrackRef): Promise<Track | null> {
    const result = await this.pool.query(
      "SELECT t.* FROM tracks t WHERE track_id=$1 AND friend_id=$2 LIMIT 2",
      [ref.track_id, ref.friend_id],
    );
    if (result.rows.length !== 1) return null;
    return result.rows[0] as Track;
  }

  async queuePlay(play: ServerPlay): Promise<void> {
    await this.pool.query(
      `INSERT INTO server_player_plays (entry_id, player_id, track_id, friend_id, release_id, started_at, output_name)
      VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (entry_id) DO NOTHING`,
      [
        play.entryId,
        play.playerId,
        play.trackId,
        play.friendId,
        play.releaseId,
        play.startedAt,
        play.outputName,
      ],
    );
  }

  async pendingPlays(): Promise<ServerPlay[]> {
    const result = await this.pool
      .query(`SELECT entry_id, player_id, track_id, friend_id, release_id, started_at, output_name
      FROM server_player_plays WHERE logged_at IS NULL ORDER BY started_at`);
    return result.rows.map((row) => ({
      entryId: row.entry_id,
      playerId: row.player_id,
      trackId: row.track_id,
      friendId: row.friend_id,
      releaseId: row.release_id,
      startedAt: new Date(row.started_at),
      outputName: row.output_name,
    }));
  }

  async markPlayLogged(entryId: string): Promise<void> {
    await this.pool.query(
      "UPDATE server_player_plays SET logged_at=now() WHERE entry_id=$1 AND logged_at IS NULL",
      [entryId],
    );
  }

  async handoffRequested(): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM player_worker_handoff WHERE phase='requested' AND updated_at > now() - interval '${HANDOFF_TTL}'`,
    );
    return result.rows.length > 0;
  }

  async markHandedOff(): Promise<void> {
    await this.pool.query(
      "UPDATE player_worker_handoff SET phase='handed_off', updated_at=now() WHERE id=1",
    );
  }

  async takeHandoff(): Promise<boolean> {
    const result = await this.pool.query(
      `DELETE FROM player_worker_handoff WHERE id=1
       RETURNING phase='handed_off' AND updated_at > now() - interval '${HANDOFF_TTL}' AS fresh`,
    );
    return result.rows[0]?.fresh === true;
  }

  private mapError(error: unknown): unknown {
    if (error && typeof error === "object" && "code" in error && error.code === "23505")
      return new ServerPlayerError(
        "ASSIGNMENT_CONFLICT",
        "Player ID, engine, or speaker is already assigned",
      );
    return error;
  }
}
