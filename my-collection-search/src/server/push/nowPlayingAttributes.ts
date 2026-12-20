import type { ServerPlayer } from "@groovenet/contracts";

/**
 * The JSON the iOS app's `PlayerSessionAttributes` decodes (#1542), which a
 * push carries under `aps.attributes` (#1550). Keep the two in step: a field
 * the app requires and this omits makes the extension drop the push. Every date
 * is a number of seconds since 1970, never a string: APNs drops a push whose
 * dates are strings. `artworkURL` is left out, so the extension looks the cover
 * up itself.
 */
export type PlayerSessionAttributes = {
  id: string;
  serverURL: string;
  playerID: string;
  playerName: string;
  entryID: string;
  trackID: string;
  friendID: number;
  title: string;
  artist: string;
  status: "playing" | "loading" | "paused" | "interrupted";
  position: number;
  positionTimestamp: number;
  duration?: number;
  volume: number;
  hasNext: boolean;
  hasPrevious: boolean;
  revision: number;
};

export const sessionIdFor = (playerId: string) => `player-${playerId}`;

/**
 * The session for `player` at `at` (seconds since 1970), or null when nothing
 * is current or it stopped: then the card goes. An error keeps the card, as
 * interrupted. The same rules as the app's `PlayerSessionAttributes(player:)`.
 */
export function sessionAttributes(
  player: ServerPlayer,
  serverURL: string,
  at: number,
): PlayerSessionAttributes | null {
  const { queue, current_entry_id, status } = player.state;
  const index = queue.findIndex((entry) => entry.id === current_entry_id);
  if (index < 0) return null;
  let mapped: PlayerSessionAttributes["status"];
  switch (status) {
    case "playing":
    case "loading":
    case "paused":
      mapped = status;
      break;
    case "error":
      mapped = "interrupted";
      break;
    default:
      return null;
  }
  const entry = queue[index];
  const duration = player.state.duration;
  return {
    id: sessionIdFor(player.id),
    serverURL,
    playerID: player.id,
    playerName: player.name,
    entryID: entry.id,
    trackID: entry.track_id,
    friendID: entry.friend_id,
    title: entry.title,
    artist: entry.artist,
    status: mapped,
    position: Math.max(0, player.state.position),
    positionTimestamp: at,
    ...(duration && duration > 0 ? { duration } : {}),
    volume: Math.min(Math.max(player.state.volume / 100, 0), 1),
    hasNext: index < queue.length - 1,
    hasPrevious: index > 0,
    revision: player.revision,
  };
}

/** Allowed drift, in seconds, before a position counts as a seek. */
const SEEK_TOLERANCE = 2;

/**
 * Whether `next` is worth a push after `previous`: anything but the position
 * moving on with the clock. A revision alone is not (the worker saves for
 * reasons the card doesn't show); a seek is, by its position jumping.
 */
export function worthPushing(
  previous: PlayerSessionAttributes | null,
  next: PlayerSessionAttributes | null,
): boolean {
  if (!previous || !next) return previous !== next;
  const strip = ({
    position: _p,
    positionTimestamp: _t,
    revision: _r,
    ...rest
  }: PlayerSessionAttributes) => JSON.stringify(rest);
  if (strip(previous) !== strip(next)) return true;
  const elapsed =
    previous.status === "playing" ? next.positionTimestamp - previous.positionTimestamp : 0;
  return Math.abs(next.position - (previous.position + elapsed)) > SEEK_TOLERANCE;
}
