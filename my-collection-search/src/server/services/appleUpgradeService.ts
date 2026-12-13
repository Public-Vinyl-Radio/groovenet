import { redisJobService } from "@/server/services/redisJobService";
import { trackRepository } from "@/server/repositories/trackRepository";
import type { AppleUpgradeCandidate } from "@/server/repositories/trackRepository";

export class AppleUpgradeError extends Error {
  constructor(
    readonly code: "not_found" | "not_eligible" | "in_progress",
    message: string,
  ) {
    super(message);
  }
}

const ACTIVE = new Set(["queued", "processing"]);

const keyOf = (t: { track_id: string; friend_id: number }) => `${t.friend_id}:${t.track_id}`;

/** Tracks with an upgrade job that has not finished, from the job records in Redis. */
async function activeUpgrades(): Promise<Set<string>> {
  const jobs = await redisJobService.getAllJobs();
  return new Set(
    jobs.filter((j) => j.job_type === "apple-upgrade" && ACTIVE.has(j.status)).map(keyOf),
  );
}

function queue(candidate: AppleUpgradeCandidate): Promise<string> {
  return redisJobService.createAppleUpgradeJob(candidate);
}

/**
 * Get the Apple Music version of a file that came from YouTube or SoundCloud
 * (#1053). Only queues the job; the worker does the keep-then-swap.
 */
export const appleUpgradeService = {
  async queueTrack(track: { track_id: string; friend_id: number }): Promise<string> {
    const [candidate] = await trackRepository.listAppleUpgradeCandidates(track);
    if (!candidate) {
      const exists = await trackRepository.findTrackByTrackIdAndFriendId(
        track.track_id,
        track.friend_id,
      );
      throw exists
        ? new AppleUpgradeError(
            "not_eligible",
            "Only a YouTube or SoundCloud file on a track with an Apple Music link can be upgraded",
          )
        : new AppleUpgradeError("not_found", "Track not found");
    }
    if ((await activeUpgrades()).has(keyOf(candidate))) {
      throw new AppleUpgradeError("in_progress", "An Apple Music upgrade is already queued");
    }
    return queue(candidate);
  },

  async countCandidates(): Promise<{ candidates: number; in_progress: number }> {
    const [candidates, active] = await Promise.all([
      trackRepository.listAppleUpgradeCandidates(),
      activeUpgrades(),
    ]);
    return {
      candidates: candidates.length,
      in_progress: candidates.filter((c) => active.has(keyOf(c))).length,
    };
  },

  /** Queue at most `limit` jobs, one per candidate not already in flight. */
  async queueAll(limit: number) {
    const [candidates, active] = await Promise.all([
      trackRepository.listAppleUpgradeCandidates(),
      activeUpgrades(),
    ]);
    const idle = candidates.filter((c) => !active.has(keyOf(c)));
    const job_ids: string[] = [];
    for (const candidate of idle.slice(0, limit)) {
      job_ids.push(await queue(candidate));
    }
    return {
      queued: job_ids.length,
      skipped_in_progress: candidates.length - idle.length,
      job_ids,
    };
  },
};
