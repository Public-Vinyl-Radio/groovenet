import { DIGITAL_PLAY_ALREADY_LOGGED, DIGITAL_SPIN_CONTEXT_TYPES } from "@groovenet/contracts";
import type { LocalPlay } from "@/lib/localPlays/localPlayTracker";

/**
 * Browser plays waiting to be posted as digital spins (#1434). Kept in
 * localStorage so a reload or a dropped connection loses none; flushed on load,
 * when the browser comes back online and after each new play.
 */
export type PendingPlay = LocalPlay & { output_name: string };

export const PENDING_PLAYS_KEY = "mcs:pending-plays";
/** The API's limit on `output_name`. */
export const OUTPUT_NAME_MAX = 255;
/** A browser that never reaches the server should not grow this forever. */
const MAX_PENDING = 500;

export type SpinPoster = (body: {
  friend_id: number;
  release_id: string;
  medium: "digital";
  played_at: string;
  context_type: string;
  output_name: string;
  track_refs: Array<{ track_id: string; friend_id: number }>;
}) => Promise<unknown>;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function isPendingPlay(value: unknown): value is PendingPlay {
  if (typeof value !== "object" || value === null) return false;
  const play = value as Record<string, unknown>;
  return (
    typeof play.track_id === "string" &&
    typeof play.friend_id === "number" &&
    typeof play.release_id === "string" &&
    typeof play.played_at === "string" &&
    typeof play.output_name === "string"
  );
}

export function readPendingPlays(storage: StorageLike | null): PendingPlay[] {
  try {
    const raw = storage?.getItem(PENDING_PLAYS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isPendingPlay) : [];
  } catch {
    return [];
  }
}

export function writePendingPlays(storage: StorageLike | null, plays: PendingPlay[]): void {
  try {
    storage?.setItem(PENDING_PLAYS_KEY, JSON.stringify(plays.slice(-MAX_PENDING)));
  } catch {
    /* Storage full or disabled: the play is still posted from memory this session. */
  }
}

const sameEntry = (a: PendingPlay, b: PendingPlay) =>
  a.track_id === b.track_id && a.friend_id === b.friend_id && a.played_at === b.played_at;

export function addPendingPlay(storage: StorageLike | null, play: PendingPlay): PendingPlay[] {
  const plays = readPendingPlays(storage).filter((existing) => !sameEntry(existing, play));
  plays.push(play);
  writePendingPlays(storage, plays);
  return plays;
}

/** What to do with a pending play after a failed post. */
export function failureOutcome(error: unknown): "done" | "drop" | "retry" {
  const { status, message } = (error ?? {}) as { status?: number; message?: string };
  // The unique digital-play index: it is already logged, which is success.
  if (status === 409 && message === DIGITAL_PLAY_ALREADY_LOGGED) return "done";
  // The API refused it (album gone, bad payload): retrying can never succeed.
  if (typeof status === "number" && status >= 400 && status < 500 && ![408, 429].includes(status))
    return "drop";
  return "retry";
}

/**
 * Posts every pending play, oldest first. Logged and duplicate plays leave the
 * queue, as do ones the API refuses for good; a network or server failure stops
 * the flush and keeps the rest for the next attempt.
 */
export async function flushPendingPlays(
  storage: StorageLike | null,
  post: SpinPoster,
): Promise<{ sent: number; remaining: number }> {
  let sent = 0;
  for (const play of readPendingPlays(storage)) {
    let outcome: "done" | "drop" | "retry";
    try {
      await post({
        friend_id: play.friend_id,
        release_id: play.release_id,
        medium: "digital",
        played_at: play.played_at,
        context_type: DIGITAL_SPIN_CONTEXT_TYPES.browser,
        output_name: play.output_name.slice(0, OUTPUT_NAME_MAX),
        track_refs: [{ track_id: play.track_id, friend_id: play.friend_id }],
      });
      outcome = "done";
    } catch (error) {
      outcome = failureOutcome(error);
      if (outcome === "drop") console.warn("[Player] dropped a play the API refused:", error);
    }
    if (outcome === "retry") break;
    if (outcome === "done") sent++;
    // Re-read: another tab may have added plays meanwhile.
    writePendingPlays(
      storage,
      readPendingPlays(storage).filter((existing) => !sameEntry(existing, play)),
    );
  }
  return { sent, remaining: readPendingPlays(storage).length };
}

/** "This browser", or "AirPlay" while Safari sends audio to an AirPlay device. */
export function browserOutputName(airPlayActive: boolean): string {
  // Browsers expose no AirPlay device name, so the route alone is named.
  return airPlayActive ? "AirPlay" : "This browser";
}
