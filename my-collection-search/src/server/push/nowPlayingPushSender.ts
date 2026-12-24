import type { ServerPlayer } from "@groovenet/contracts";
import { redactTokens, type PushOutcome, type NowPlayingPushEvent } from "./apnsClient";
import {
  sessionAttributes,
  worthPushing,
  type PlayerSessionAttributes,
} from "./nowPlayingAttributes";
import type {
  NowPlayingTokenRow,
  nowPlayingPushRepository,
} from "@/server/repositories/nowPlayingPushRepository";

/**
 * Turns player snapshots into APNs pushes for the iOS lock screen (#1550).
 *
 * - `update` to each open session of the player when the card would change
 *   (track, status, volume, queue edges, a seek), never for the position moving
 *   on. Bursts are folded: sent after `quietMs` without a change, or `maxWaitMs`
 *   after the first one at the latest (volume drags arrive as bursts).
 * - `end` `stopEndMs` after the player stops, or `pauseEndMs` after it pauses
 *   or errors, unless it plays again first. Its sessions are then marked ended.
 * - `start` to every start token whose device has no open session for the
 *   player, when it begins playing (once per playing stretch).
 *
 * Only snapshots drive it: a device registering a token never sends a push,
 * or the phone and the server would answer each other. One instance runs in
 * the process holding the sender lease.
 */

export type NowPlayingPushTiming = {
  quietMs: number;
  maxWaitMs: number;
  stopEndMs: number;
  pauseEndMs: number;
};

export const DEFAULT_TIMING: NowPlayingPushTiming = {
  quietMs: 1_000,
  maxWaitMs: 5_000,
  stopEndMs: 2 * 60_000,
  pauseEndMs: 30 * 60_000,
};

export type NowPlayingPushDeps = {
  repo: Pick<
    typeof nowPlayingPushRepository,
    "liveSessions" | "startTokens" | "endSessions" | "drop"
  >;
  /** `environment` is the token's APNs host, null when unknown (#1610). */
  push: (
    token: string,
    payload: unknown,
    environment: NowPlayingTokenRow["environment"],
  ) => Promise<PushOutcome>;
  now?: () => number;
  timing?: Partial<NowPlayingPushTiming>;
};

type PlayerState = {
  player: ServerPlayer;
  /** When the snapshot arrived, in seconds: its position is as of then. */
  at: number;
  observed: PlayerSessionAttributes | null;
  flushTimer?: ReturnType<typeof setTimeout>;
  pendingSince?: number;
  pendingStart: boolean;
  endTimer?: ReturnType<typeof setTimeout>;
  endKind?: "stop" | "pause";
  /** A start went out (or was due) for this playing stretch. */
  started: boolean;
};

const ACTIVE = new Set(["playing", "loading"]);

export function pushPayload(
  event: NowPlayingPushEvent,
  timestamp: number,
  attributes?: PlayerSessionAttributes,
) {
  return { aps: { event, timestamp, ...(attributes ? { attributes } : {}) } };
}

export class NowPlayingPushSender {
  private readonly players = new Map<string, PlayerState>();
  private readonly timing: NowPlayingPushTiming;
  private readonly now: () => number;
  private stopped = false;

  constructor(private readonly deps: NowPlayingPushDeps) {
    this.timing = { ...DEFAULT_TIMING, ...deps.timing };
    this.now = deps.now ?? Date.now;
  }

  /** A snapshot from the player worker. */
  observe(player: ServerPlayer): void {
    if (this.stopped) return;
    const at = this.now() / 1000;
    const next = sessionAttributes(player, "", at);
    const state = this.players.get(player.id);
    if (!state) {
      // First sight (start-up, or this process just took the lease): catch the
      // open sessions up and set the end timers, but don't start any session.
      const fresh: PlayerState = {
        player,
        at,
        observed: next,
        pendingStart: false,
        started: !!next && ACTIVE.has(next.status),
      };
      this.players.set(player.id, fresh);
      this.scheduleEnd(fresh);
      if (next) this.scheduleFlush(fresh);
      return;
    }
    const previous = state.observed;
    state.player = player;
    state.at = at;
    state.observed = next;
    this.scheduleEnd(state);
    if (!next) {
      this.cancelFlush(state);
      state.started = false;
      return;
    }
    const wasActive = !!previous && ACTIVE.has(previous.status);
    if (ACTIVE.has(next.status) && !wasActive && !state.started) {
      state.started = true;
      state.pendingStart = true;
    }
    if (state.pendingStart || worthPushing(previous, next)) this.scheduleFlush(state);
  }

  /** The worker no longer lists the player: its sessions end now. */
  forget(playerId: string): void {
    const state = this.players.get(playerId);
    if (!state) return;
    this.cancelFlush(state);
    clearTimeout(state.endTimer);
    this.players.delete(playerId);
    void this.end(playerId);
  }

  /** Drops every timer; for losing the lease or shutting down. */
  stop(): void {
    this.stopped = true;
    for (const state of this.players.values()) {
      this.cancelFlush(state);
      clearTimeout(state.endTimer);
    }
    this.players.clear();
  }

  private scheduleEnd(state: PlayerState): void {
    const attributes = state.observed;
    const kind = !attributes ? "stop" : ACTIVE.has(attributes.status) ? undefined : "pause";
    if (kind === state.endKind) return;
    clearTimeout(state.endTimer);
    state.endTimer = undefined;
    state.endKind = kind;
    if (!kind) return;
    const id = state.player.id;
    state.endTimer = setTimeout(
      () => {
        state.endTimer = undefined;
        state.started = false;
        this.cancelFlush(state);
        void this.end(id);
      },
      kind === "stop" ? this.timing.stopEndMs : this.timing.pauseEndMs,
    );
    state.endTimer.unref?.();
  }

  private scheduleFlush(state: PlayerState): void {
    const now = this.now();
    state.pendingSince ??= now;
    const wait = Math.min(this.timing.quietMs, state.pendingSince + this.timing.maxWaitMs - now);
    clearTimeout(state.flushTimer);
    state.flushTimer = setTimeout(() => void this.flush(state), Math.max(0, wait));
    state.flushTimer.unref?.();
  }

  private cancelFlush(state: PlayerState): void {
    clearTimeout(state.flushTimer);
    state.flushTimer = undefined;
    state.pendingSince = undefined;
    state.pendingStart = false;
  }

  private async flush(state: PlayerState): Promise<void> {
    const start = state.pendingStart;
    state.flushTimer = undefined;
    state.pendingSince = undefined;
    state.pendingStart = false;
    if (this.stopped) return;
    // Never without a card: losing it cancels the pending flush.
    const { player, at } = state;
    const timestamp = Math.floor(this.now() / 1000);
    const attributesFor = (row: NowPlayingTokenRow) =>
      sessionAttributes(player, row.server_url, at) as PlayerSessionAttributes;
    try {
      const sessions = await this.deps.repo.liveSessions(player.id);
      for (const row of sessions)
        await this.send(row, pushPayload("update", timestamp, attributesFor(row)));
      if (!start) return;
      const open = new Set(sessions.map((row) => row.api_token_id));
      for (const row of await this.deps.repo.startTokens()) {
        if (open.has(row.api_token_id)) continue;
        await this.send(row, pushPayload("start", timestamp, attributesFor(row)));
      }
    } catch (error) {
      console.warn(`[now-playing-push] update failed: ${describe(error)}`);
    }
  }

  private async end(playerId: string): Promise<void> {
    try {
      const sessions = await this.deps.repo.liveSessions(playerId);
      if (!sessions.length) return;
      const payload = pushPayload("end", Math.floor(this.now() / 1000));
      for (const row of sessions) await this.send(row, payload);
      await this.deps.repo.endSessions(playerId);
    } catch (error) {
      console.warn(`[now-playing-push] end failed: ${describe(error)}`);
    }
  }

  private async send(row: NowPlayingTokenRow, payload: unknown): Promise<void> {
    const outcome = await this.deps.push(row.token, payload, row.environment);
    if (outcome === "drop") {
      // Logged by row id only: the token is a device credential.
      console.info(`[now-playing-push] dropping token ${row.id}: APNs rejected it`);
      await this.deps.repo.drop(row.token);
    }
  }
}

function describe(error: unknown): string {
  return redactTokens(error instanceof Error ? error.message : String(error));
}
