import type { JobOutcomeResponse } from "@groovenet/contracts";
import { analytics } from "@/lib/analytics/server";
import { notifyDownloadEnded } from "@/server/notifications/triggers";
import { redisJobService, type JobStatus } from "@/server/services/redisJobService";

/**
 * What a download job's end means for analytics and banners (#345). Shared by
 * the worker's `POST /api/jobs/{id}/outcome` (the previous release's callback) and
 * the provider result route (#1677), which records the outcome itself.
 */

/** The downloader names analytics has always used, by provider id. */
const LEGACY_DOWNLOADERS: Record<string, string> = { "apple-music": "gamdl" };
const LEGACY_DOWNLOADER_NAMES = ["gamdl", "yt-dlp"];
const URL_KINDS = {
  apple_music_url: "apple_music",
  youtube_url: "youtube",
  soundcloud_url: "soundcloud",
} as const;

export type OutcomeReport =
  { status: 200; body: JobOutcomeResponse } | { status: 404 | 409; body: { error: string } };

const reported = (value: boolean): OutcomeReport => ({ status: 200, body: { reported: value } });

function durationMs(job: JobStatus): number | null {
  const started = job.started_at ?? job.created_at;
  return Number.isFinite(started) && Number.isFinite(job.updated_at)
    ? Math.max(0, job.updated_at - started)
    : null;
}

/**
 * Read the downloader and link kind a completed job's result names. A provider's
 * result says `provider` (and `link_kind`); the previous worker said `downloader`
 * and `source_url_key`, which still counts.
 */
export function downloadedBy(
  result: JobStatus["result"],
): { downloader: string; urlKind: string } | null {
  const provider = result?.provider;
  const downloaderField = result?.downloader;
  const downloader =
    typeof provider === "string" && provider
      ? (LEGACY_DOWNLOADERS[provider] ?? provider)
      : typeof downloaderField === "string" && LEGACY_DOWNLOADER_NAMES.includes(downloaderField)
        ? downloaderField
        : null;
  if (!downloader) return null;
  const linkKind = result?.link_kind;
  const urlKey = result?.source_url_key;
  if (typeof linkKind === "string" && linkKind) return { downloader, urlKind: linkKind };
  if (typeof urlKey === "string" && urlKey in URL_KINDS) {
    return { downloader, urlKind: URL_KINDS[urlKey as keyof typeof URL_KINDS] };
  }
  return null;
}

/**
 * Report a finished download job's outcome. The job's record in Redis is
 * authoritative; reporting twice is harmless, only the first call is counted.
 */
export async function reportJobOutcome(jobId: string, request?: Request): Promise<OutcomeReport> {
  const job = await redisJobService.getJobStatus(jobId);
  if (!job) return { status: 404, body: { error: "Job not found" } };
  if (job.status !== "completed" && job.status !== "failed") {
    return { status: 409, body: { error: `Job is ${job.status}, not finished` } };
  }

  // A download job for a track with no remote URL is analysed in place and
  // never downloads anything; that is not a download outcome.
  const downloaded = downloadedBy(job.result);
  if (job.job_type !== "download" || (job.status === "completed" && !downloaded)) {
    return reported(false);
  }

  if (!(await redisJobService.markOutcomeReported(jobId))) return reported(false);

  if (job.status === "completed" && downloaded) {
    analytics.track(
      "track_download_completed",
      {
        track_id: job.track_id,
        downloader: downloaded.downloader,
        url_kind: downloaded.urlKind,
        duration_ms: durationMs(job),
        analysis_ok: job.result?.analysis_status !== "failed",
      },
      { request },
    );
  } else {
    analytics.track(
      "track_download_failed",
      { track_id: job.track_id, duration_ms: durationMs(job) },
      { request },
    );
  }
  // A terminal failure, or a download whose analysis failed, is a banner (#1578).
  // After the once-only claim above, so a repeated report queues nothing.
  try {
    await notifyDownloadEnded(job);
  } catch (error) {
    console.error("Could not queue the download banner:", error);
  }
  return reported(true);
}
