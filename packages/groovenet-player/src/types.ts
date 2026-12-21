import type { EngineSession } from "@groovenet/contracts";
import type { Track } from "@groovenet/client";

export interface QueueEntry {
  id: string;
  track: Track;
}

export type PlaybackStatus = "stopped" | "loading" | "playing" | "paused" | "ended" | "error";

export interface PlaybackSnapshot {
  status: PlaybackStatus;
  current: QueueEntry | null;
  queue: QueueEntry[];
  position: number;
  duration: number | null;
  volume: number;
  error: PlayerError | null;
}

export interface AudioDevice {
  id: string;
  name: string;
  description?: string;
  /**
   * False when the engine lists the output but would refuse it right now
   * (busy, needs authorization). Absent when the backend cannot tell.
   */
  selectable?: boolean;
}

export interface PlaybackSource {
  url: string;
  headers?: Record<string, string>;
}

export interface PlaybackBackendEvents {
  position: (position: number, duration: number | null) => void;
  ended: () => void;
  error: (error: PlayerError) => void;
}

/** What a new worker finds on an engine its predecessor was playing (#1513). */
export type Adoption =
  | { outcome: "owned"; paused: boolean; position: number; duration: number | null }
  /** The adopted item reached its end while no worker was watching. */
  | { outcome: "ended" }
  /** The engine no longer holds the recorded session. */
  | { outcome: "lost" };

export interface PlaybackBackend {
  on<E extends keyof PlaybackBackendEvents>(event: E, listener: PlaybackBackendEvents[E]): this;
  off<E extends keyof PlaybackBackendEvents>(event: E, listener: PlaybackBackendEvents[E]): this;
  load(source: PlaybackSource): Promise<void>;
  pause(paused: boolean): Promise<void>;
  seek(seconds: number): Promise<void>;
  setVolume(volume: number): Promise<void>;
  listDevices(): Promise<AudioDevice[]>;
  setOutputDevice(deviceId: string): Promise<void>;
  /** Transport evidence for server resume policy; selected alone is not connected. */
  outputConnection?(): Promise<"connected" | "disconnected" | "unknown">;
  /** Durable ownership supplied only by the elected server worker. */
  configureSessionRecovery?(
    session: EngineSession | null,
    persist: (session: EngineSession | null) => Promise<void>,
    engineId: string,
  ): void;
  /** Explicitly authorized foreign-engine takeover; never used by normal play. */
  takeOver?(): Promise<void>;
  close(): Promise<void>;
  /** Stop watching without touching the engine, so its playback carries on (#1513). */
  detach?(): Promise<void>;
  /** Take over the engine session recorded by `configureSessionRecovery` if it is still playing. */
  adopt?(): Promise<Adoption>;
}

export type PlayerErrorCode =
  | "NO_AUDIO"
  | "MPV_NOT_FOUND"
  | "MPV_EXITED"
  | "MPV_IPC"
  | "STREAM_FAILED"
  | "DEVICE_UNAVAILABLE"
  | "INVALID_ARGUMENT"
  | "ENGINE_UNAVAILABLE"
  | "ENGINE_INCOMPATIBLE"
  | "ENGINE_AUTH"
  | "ENGINE_TIMEOUT"
  | "ENGINE_API"
  | "DEVICE_BUSY"
  | "DEVICE_AUTH"
  | "PLAYBACK_INTERRUPTED";

/**
 * Why a selected output stopped working, when the backend can tell. The server
 * worker uses it to name the lost speaker and to watch for its return.
 */
export type OutputFailureReason =
  "output_lost" | "disconnected" | "not_listed" | "activation_failed";

export class PlayerError extends Error {
  readonly reason?: OutputFailureReason;
  constructor(
    readonly code: PlayerErrorCode,
    message: string,
    options?: ErrorOptions & { reason?: OutputFailureReason },
  ) {
    super(message, options);
    this.name = "PlayerError";
    if (options?.reason) this.reason = options.reason;
  }
}
