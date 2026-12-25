import { promises as fs } from "node:fs";
import path from "node:path";
import {
  fetchResultSchema,
  type FetchResult,
  type ProviderFile,
  type ProviderResultResponse,
} from "@groovenet/contracts";
import {
  audioAttachService,
  type AttachSource,
  type AttachResult,
} from "@/server/services/audioAttachService";
import { reportJobOutcome } from "@/server/services/jobOutcomeService";
import {
  incomingRoot,
  providerJobService,
  removeIncomingDir,
  type ProviderJobRecord,
} from "@/server/services/providerJobService";
import { redisJobService } from "@/server/services/redisJobService";

/**
 * What a provider's result becomes (#1677, design §3.7): the app validates and attaches
 * the files the provider wrote into its incoming directory, writes the job's record, and
 * reports the outcome. A provider never touches the library or the track row.
 */

export type ResultOutcome =
  | { ok: true; response: ProviderResultResponse }
  | { ok: false; status: 400 | 404 | 409; error: string };

/** The `audio_source` values this release may write; other kinds are recorded as the provider. */
const BUILT_IN_SOURCES = new Set<string>(["apple_music", "youtube", "soundcloud"]);

const LEGACY_DOWNLOADERS: Record<string, string> = { "apple-music": "gamdl" };

type AttachedFile = Extract<AttachResult, { status: "attached" }>;

type Located = { file: ProviderFile; trackId: string; absolute: string };

/** Resolve a reported file inside the job's output directory, refusing anything else. */
export async function locate(
  record: ProviderJobRecord,
  file: ProviderFile,
): Promise<{ ok: true; absolute: string } | { ok: false; reason: string }> {
  const base = path.resolve(incomingRoot(record.job.provider), record.job.output.dir);
  const absolute = path.resolve(base, file.path);
  if (!absolute.startsWith(base + path.sep)) {
    return { ok: false, reason: `${file.path} is outside the output directory` };
  }
  const stat = await fs.lstat(absolute).catch(() => null);
  if (!stat) return { ok: false, reason: `${file.path} is missing` };
  if (!stat.isFile()) return { ok: false, reason: `${file.path} is not a regular file` };
  return { ok: true, absolute };
}

function trackFor(record: ProviderJobRecord, file: ProviderFile): string | null {
  const tracks = record.job.target.tracks;
  if (file.track_id) return tracks.some((t) => t.track_id === file.track_id) ? file.track_id : null;
  if (file.position) return tracks.find((t) => t.position === file.position)?.track_id ?? null;
  return tracks.length === 1 ? tracks[0].track_id : null;
}

function qualityFallback(result: FetchResult) {
  const fallback = result.quality_fallback;
  if (!fallback || !/aac/i.test(fallback.delivered)) return {};
  return {
    fallback: "aac",
    fallback_reason:
      fallback.reason === "wrapper_signed_out" ? "wrapper_signed_out" : "download_error",
  };
}

async function attachAll(
  record: ProviderJobRecord,
  result: FetchResult,
  request?: Request,
): Promise<{ attached: { track_id: string; attach: AttachedFile }[]; problems: string[] }> {
  const { job } = record;
  const linkKind = job.source?.link_kind ?? null;
  const source: AttachSource =
    linkKind && BUILT_IN_SOURCES.has(linkKind) ? (linkKind as AttachSource) : "unknown";
  const located: Located[] = [];
  const problems: string[] = [];
  for (const file of result.files) {
    const trackId = trackFor(record, file);
    if (!trackId) {
      problems.push(`${file.path} does not match a track of this job`);
      continue;
    }
    const found = await locate(record, file);
    if (!found.ok) problems.push(found.reason);
    else located.push({ file, trackId, absolute: found.absolute });
  }

  const attached: { track_id: string; attach: AttachedFile }[] = [];
  for (const item of located) {
    const attach = await audioAttachService.attach({
      friend_id: job.target.friend_id,
      track_id: item.trackId,
      file: item.absolute,
      source,
      provider: job.provider,
      provenance: {
        job_id: job.job_id,
        link_kind: linkKind,
        url: result.source?.url ?? job.source?.url ?? null,
        ...(result.source?.provider_ref ? { provider_ref: result.source.provider_ref } : {}),
      },
      policy: job.replace ? "replace" : "keep_both_prefer_new",
      // The downloaders never queued cover art, and a failing `extract-cover-art` job for
      // a file with no embedded picture would show up on the Jobs page for every one.
      queue: { coverArt: false },
      request,
    });
    if (attach.status === "attached") attached.push({ track_id: item.trackId, attach });
    else
      problems.push(
        attach.status === "rejected"
          ? attach.message
          : `${item.file.path}: the track already has audio`,
      );
  }
  return { attached, problems };
}

export const providerResultService = {
  async record(jobId: string, body: unknown, request?: Request): Promise<ResultOutcome> {
    const record = await providerJobService.get(jobId);
    if (!record) return { ok: false, status: 404, error: "No such job" };
    if (record.job.op !== "fetch") {
      return { ok: false, status: 400, error: "Only fetch results are accepted" };
    }
    const parsed = fetchResultSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return {
        ok: false,
        status: 400,
        error: `Invalid result: ${first.path.join(".") || "body"} ${first.message}`,
      };
    }
    const result = parsed.data;

    // From here the result owns the job: only one caller gets to release a lease, so a
    // late result after the reaper requeued it cannot attach twice.
    if (!(await providerJobService.release(record))) {
      await removeIncomingDir(record.job.provider, record.job.output.dir);
      return { ok: false, status: 409, error: "The job is no longer leased to this provider" };
    }

    if (result.status === "failed") {
      const error = result.error!;
      const outcome = await providerJobService.retryOrFail(
        record,
        { message: error.message, retryable: error.retryable, code: error.code },
        request,
      );
      return { ok: true, response: { outcome: outcome === "failed" ? "failed" : "requeued" } };
    }

    const { attached, problems } = await attachAll(record, result, request);
    if (attached.length === 0) {
      const outcome = await providerJobService.retryOrFail(
        record,
        {
          message: problems[0] ?? "the provider returned no usable audio file",
          retryable: false,
        },
        request,
      );
      return { ok: true, response: { outcome: outcome === "failed" ? "failed" : "requeued" } };
    }

    const { job } = record;
    const first = attached[0];
    const done = first.attach;
    const analysisJob = done.analysis_job_id ?? null;
    const analysisError = analysisJob ? undefined : "Failed to enqueue analysis job";
    const jobResult = {
      success: true,
      local_audio_url: done.local_audio_url,
      track_id: first.track_id,
      friend_id: job.target.friend_id,
      provider: job.provider,
      link_kind: job.source?.link_kind,
      // Beside the provider, for what still reads the worker's names: the Jobs page, and the
      // previous release's outcome route while both colours run (#1477).
      downloader: LEGACY_DOWNLOADERS[job.provider] ?? job.provider,
      ...(job.source && BUILT_IN_SOURCES.has(job.source.link_kind)
        ? { source_url_key: `${job.source.link_kind}_url` }
        : {}),
      analysis_status: analysisError ? "failed" : "queued",
      ...(analysisJob ? { analysis_job_id: analysisJob } : {}),
      ...(analysisError ? { analysis_error: analysisError } : {}),
      ...qualityFallback(result),
    };
    await redisJobService.updateJob(
      jobId,
      {
        status: "completed",
        progress: 100,
        result: JSON.stringify(jobResult),
        ...(analysisError ? { analysis_error: analysisError } : {}),
      },
      {
        terminal: true,
        logs: [
          ...(done.alternate_audio_url
            ? [`Keeping ${done.alternate_audio_url} beside ${done.local_audio_url}`]
            : []),
          ...problems.map((p) => `Skipped: ${p}`),
          ...(analysisJob ? [`Queued analysis job ${analysisJob}`] : []),
        ],
      },
    );
    await removeIncomingDir(job.provider, job.output.dir);
    await reportJobOutcome(jobId, request).catch((e) =>
      console.error("Could not report the outcome of job %s:", jobId, e),
    );
    return { ok: true, response: { outcome: "completed" } };
  },
};
