import type {
  AppleUpgradeBulkResponse,
  AppleUpgradeCandidatesResponse,
} from "@/api-contract/appleUpgrade";
import { http } from "@/services/http";

const json = { "Content-Type": "application/json" };

/** Queue the Apple Music version of one track's YouTube/SoundCloud file (#1053). */
export function queueAppleUpgrade(track: {
  track_id: string;
  friend_id: number;
}): Promise<{ job_id: string }> {
  return http("/api/tracks/apple-upgrade", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ track_id: track.track_id, friend_id: track.friend_id }),
  });
}

export function fetchAppleUpgradeCandidates(): Promise<AppleUpgradeCandidatesResponse> {
  return http("/api/system/storage/apple-upgrade", { cache: "no-store" });
}

/** Queues at most `limit` jobs: the count the owner just confirmed. */
export function queueAppleUpgrades(limit: number): Promise<AppleUpgradeBulkResponse> {
  return http("/api/system/storage/apple-upgrade", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ limit }),
  });
}
