import { dbQuery } from "@/lib/serverDb";
import { formatMarketPrice } from "@/lib/albumMarket";
import { enqueueNotification } from "./notificationService";

/**
 * Triggers for banner notifications (#1578, epic #1576). Each decides whether an
 * event deserves a banner and calls `enqueueNotification`; delivery is the
 * outbox's job (#1577).
 *
 * Whose banner: a library (`friend_id`) belongs to the household profile whose
 * `discogs_username` is the library's Discogs username. A library nobody
 * claims, such as a friend's, falls to the household owner, who runs the
 * install and its downloads. The job record and the wantlist row carry no
 * requesting profile, so the library is the owner of an event.
 *
 * The outbox only dedupes rows still waiting to go (a sent row frees its key),
 * so these triggers also look for an earlier row with the key before queuing.
 */

/** A multi-track album fails track by track; a failure this long after the last banner is a new one. */
export const DOWNLOAD_FAILED_WINDOW_HOURS = 6;

const REASON_MAX = 160;

export type TriggerDeps = {
  enqueue?: typeof enqueueNotification;
  profileForLibrary?: (friendId: number) => Promise<string | null>;
  alreadyQueued?: (
    userId: string,
    dedupeKey: string,
    withinHours: number | null,
  ) => Promise<boolean>;
  albumForTrack?: (trackId: string, friendId: number) => Promise<AlbumRef | null>;
};

export type AlbumRef = { id: number; release_id: string; title: string; artist: string | null };

/** The profile a library's banners go to; null when there is no profile at all. */
export async function profileForLibrary(friendId: number): Promise<string | null> {
  const { rows } = await dbQuery<{ id: string }>(
    `SELECT u.id FROM users u
       LEFT JOIN friends f ON f.id = $1 AND lower(f.username) = lower(u.discogs_username)
      WHERE f.id IS NOT NULL OR u.is_owner
      ORDER BY (f.id IS NOT NULL) DESC, u.is_owner DESC
      LIMIT 1`,
    [friendId],
  );
  return rows[0]?.id ?? null;
}

/** Whether this profile already has a row with the key, sent or not; `withinHours` limits how far back. */
export async function alreadyQueued(
  userId: string,
  dedupeKey: string,
  withinHours: number | null,
): Promise<boolean> {
  const { rows } = await dbQuery(
    `SELECT 1 FROM notifications
      WHERE user_id = $1 AND dedupe_key = $2
        AND ($3::int IS NULL OR created_at > now() - make_interval(hours => $3))
      LIMIT 1`,
    [userId, dedupeKey, withinHours],
  );
  return rows.length > 0;
}

export async function albumForTrack(trackId: string, friendId: number): Promise<AlbumRef | null> {
  const { rows } = await dbQuery<AlbumRef>(
    `SELECT a.id, a.release_id, a.title, a.artist
       FROM tracks t
       JOIN albums a ON a.release_id = t.release_id AND a.friend_id = t.friend_id
      WHERE t.track_id = $1 AND t.friend_id = $2
      LIMIT 1`,
    [trackId, friendId],
  );
  return rows[0] ?? null;
}

const firstLine = (text: string) => text.trim().split("\n")[0].trim();
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const albumLink = (releaseId: string, friendId: number) =>
  `groovenet://albums/${encodeURIComponent(releaseId)}?friend_id=${friendId}`;

export type DownloadJobEnd = {
  status: "queued" | "processing" | "completed" | "failed";
  track_id: string;
  friend_id: number;
  error?: string;
  analysis_error?: string;
  result?: { analysis_status?: string; analysis_error?: string };
};

/** What a finished download job has to say: a terminal failure, a failed analysis, or nothing. */
export function downloadFailureReason(job: DownloadJobEnd): string | null {
  if (job.status === "failed")
    return clip(firstLine(job.error ?? "") || "Download failed", REASON_MAX);
  if (job.status === "completed" && job.result?.analysis_status === "failed") {
    const detail = firstLine(job.result.analysis_error ?? job.analysis_error ?? "");
    return clip(
      detail ? `Essentia analysis failed: ${detail}` : "Essentia analysis failed",
      REASON_MAX,
    );
  }
  return null;
}

/**
 * A download job has ended (called once per job, from the worker's outcome
 * report). The worker records `failed` only after its own fallbacks (the AAC
 * retry, the other URLs), so a job that fails and is retried to success ends
 * `completed` and says nothing. One banner per album: the key is the album, so
 * the other tracks of a failing album fold into it. Returns whether queued.
 */
export async function notifyDownloadEnded(
  job: DownloadJobEnd,
  deps: TriggerDeps = {},
): Promise<boolean> {
  const reason = downloadFailureReason(job);
  if (!reason) return false;
  const album = await (deps.albumForTrack ?? albumForTrack)(job.track_id, job.friend_id);
  if (!album) return false;
  const userId = await (deps.profileForLibrary ?? profileForLibrary)(job.friend_id);
  if (!userId) return false;
  const dedupeKey = `download_failed:${album.id}`;
  if (
    await (deps.alreadyQueued ?? alreadyQueued)(userId, dedupeKey, DOWNLOAD_FAILED_WINDOW_HOURS)
  ) {
    return false;
  }
  const { created } = await (deps.enqueue ?? enqueueNotification)({
    userId,
    category: "download_failed",
    title: album.artist ? `${album.artist} – ${album.title}` : album.title,
    body: reason,
    deepLink: albumLink(album.release_id, job.friend_id),
    dedupeKey,
  });
  return created;
}

export type PriceHit = {
  releaseId: string;
  friendId: number;
  title: string;
  artist: string | null;
  lowestPrice: number | null;
  numForSale: number;
  currency: string | null;
  /** The VG+ price suggestion: the only target there is today. */
  target: { value: number; currency: string } | null;
};

/** Whether the lowest asking price is at or under the target, in the same currency. */
export function isPriceHit(
  hit: Pick<PriceHit, "lowestPrice" | "numForSale" | "currency" | "target">,
) {
  return (
    hit.numForSale > 0 &&
    hit.lowestPrice != null &&
    hit.target != null &&
    hit.target.currency === hit.currency &&
    hit.lowestPrice <= hit.target.value
  );
}

/**
 * A scheduled market refresh finished for a wanted album. Banner when the
 * lowest price is at or under the target. Discogs' stats give a price but no
 * listing, so the key is the release and the price: the same price never
 * banners twice, a new lower one does. Returns whether queued.
 */
export async function notifyWantlistPrice(hit: PriceHit, deps: TriggerDeps = {}): Promise<boolean> {
  if (!isPriceHit(hit)) return false;
  const userId = await (deps.profileForLibrary ?? profileForLibrary)(hit.friendId);
  if (!userId) return false;
  const dedupeKey = `wantlist_price:${hit.releaseId}:${hit.lowestPrice!.toFixed(2)}${hit.currency}`;
  if (await (deps.alreadyQueued ?? alreadyQueued)(userId, dedupeKey, null)) return false;
  const price = formatMarketPrice(hit.lowestPrice!, hit.currency);
  const target = formatMarketPrice(hit.target!.value, hit.target!.currency);
  const copies = hit.numForSale === 1 ? "1 copy" : `${hit.numForSale} copies`;
  const { created } = await (deps.enqueue ?? enqueueNotification)({
    userId,
    category: "wantlist_price",
    title: hit.artist ? `${hit.artist} – ${hit.title}` : hit.title,
    body: `Lowest ${price} on Discogs, at or under the ${target} VG+ price (${copies} for sale)`,
    deepLink: albumLink(hit.releaseId, hit.friendId),
    dedupeKey,
  });
  return created;
}
