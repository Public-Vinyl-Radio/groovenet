import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import type { TrackAudioFileFields } from "@groovenet/contracts";
import { LOSSY_EXTENSIONS, planAudioLinks } from "@/lib/planAudioLinks";
import { trackAudioFileRepository } from "@/server/repositories/trackAudioFileRepository";
import { trackRepository } from "@/server/repositories/trackRepository";
import { redisJobService } from "@/server/services/redisJobService";
import { trackAudioMetadataService } from "@/server/services/trackAudioMetadataService";
import { applyTrackUpdate } from "@/server/services/trackUpdateService";
import { uploadStorageFor, type UploadStorage } from "@/server/services/uploadAudioFormat";

// execFile, never exec: arguments go to ffmpeg as an array, so nothing in a
// file name or a track id can reach a shell (#1155).
const execFileAsync = promisify(execFile);

/**
 * The one place a finished audio file becomes a track's audio (#1675, design
 * `docs/design/download-providers.md` §3.7).
 *
 * Whatever supplied the file (an upload today; a provider, the watch folder or
 * a vinyl master next) gets the same treatment: ffprobe validation, a place in
 * the library, the FLAC-first primary/alternate rule, a row update through
 * `applyTrackUpdate` (so the fingerprint trigger and the embedding queues fire
 * exactly as for a PATCH), and the analysis and cover-art jobs.
 *
 * Nothing is touched until the file has probed as audio, and a failed row
 * update removes the file it just placed.
 */

/**
 * - `fill`: only when the track has no audio; otherwise nothing changes.
 * - `replace`: the new file becomes primary; the old one is deleted once the row
 *   has accepted the new one, and only if no other track still uses it.
 * - `keep_both_prefer_new`: the new file becomes primary and the old one stays as
 *   an alternate, except that a FLAC is never displaced by a lossy file.
 */
export const ATTACH_POLICIES = ["fill", "replace", "keep_both_prefer_new"] as const;
export type AttachPolicy = (typeof ATTACH_POLICIES)[number];

/** The `audio_source` values this release writes; the contracts reject any other. */
export type AttachSource = NonNullable<TrackAudioFileFields["audio_source"]>;

export type AttachInput = {
  friend_id: number;
  track_id: string;
  /**
   * Absolute path of the finished file. It is moved into the library when both are
   * on one filesystem and copied otherwise, so the caller removes what is left.
   */
  file: string;
  source: AttachSource;
  /** The provider that supplied it; null for built-in sources. */
  provider?: string | null;
  /** What the source knew about the file, kept on the row as jsonb. */
  provenance?: Record<string, unknown> | null;
  policy: AttachPolicy;
  /**
   * `track_id` names the file `<track_id>.<ext>`, the layout the primary/alternate
   * rule reads. `unique` gives it a name of its own and skips the rule (uploads).
   */
  naming?: "track_id" | "unique";
  /** Queue `analyze-local` / `extract-cover-art` (both default true). */
  queue?: { analysis?: boolean; coverArt?: boolean };
  /** The caller's request, for who is acting and for analytics. */
  request?: Request;
};

export type AttachRejection =
  "track_not_found" | "not_readable" | "unsupported_format" | "store_failed" | "update_failed";

export type AttachResult =
  | {
      status: "attached";
      /** The primary file after the attach, which may be a FLAC that was already there. */
      local_audio_url: string;
      alternate_audio_url: string | null;
      primary_changed: boolean;
      /** The previous primary, deleted because the policy was `replace`. */
      removed: string | null;
      storage: UploadStorage;
      analysis_job_id: string | null;
      cover_art_job_id: string | null;
      /** A queueing failure; the attach itself still succeeded. */
      queue_errors: string[];
    }
  | { status: "skipped"; reason: "has_audio" }
  | { status: "rejected"; code: AttachRejection; message: string };

export function audioLibraryDir(): string {
  return process.env.AUDIO_DIR || path.join(process.cwd(), "audio");
}

/** Lossless to FLAC, keeping tags and an embedded cover. */
export function flacArgs(input: string, output: string): string[] {
  return [
    "-y",
    "-i",
    input,
    "-map",
    "0:a:0",
    "-map",
    "0:v?",
    "-map_metadata",
    "0",
    "-c:a",
    "flac",
    "-c:v",
    "copy",
    output,
  ];
}

/** Track ids are client input: only filename-safe characters reach a path. */
export function safeTrackId(trackId: string): string {
  const cleaned = trackId.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_");
  return cleaned.length > 0 ? cleaned : "_";
}

async function removeIfPresent(filePath: string) {
  try {
    await fs.unlink(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      console.warn("Cleanup warning:", err);
    }
  }
}

async function nonEmptyFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/** Write `src` to `dest` through a hidden temp name, so a reader never sees half a file. */
async function store(storage: UploadStorage, src: string, dest: string) {
  const temp = path.join(path.dirname(dest), `.attach-${randomUUID()}.${storage.extension}`);
  try {
    if (storage.action === "keep") {
      try {
        await fs.rename(src, temp);
      } catch (err) {
        // Across filesystems (an upload's temp dir) a rename is not possible: copy.
        if ((err as NodeJS.ErrnoException)?.code !== "EXDEV") throw err;
        await fs.copyFile(src, temp);
      }
    } else {
      await execFileAsync("ffmpeg", flacArgs(src, temp));
    }
    // Other containers read the library as another user, on a read-only mount.
    await fs.chmod(temp, 0o644);
    await fs.rename(temp, dest);
  } catch (err) {
    await removeIfPresent(temp);
    throw err;
  }
}

export type InspectResult =
  { ok: true; storage: UploadStorage } | { ok: false; code: "not_readable" | "unsupported_format" };

/** Probe a file and decide how the library would store it. Touches nothing. */
export async function inspectAudioFile(file: string): Promise<InspectResult> {
  let probe: unknown;
  try {
    probe = await trackAudioMetadataService.runFfprobe(file);
  } catch {
    return { ok: false, code: "not_readable" };
  }
  const storage = uploadStorageFor(probe);
  return storage ? { ok: true, storage } : { ok: false, code: "unsupported_format" };
}

const REJECTION_MESSAGES: Record<AttachRejection, string> = {
  track_not_found: "Track not found",
  not_readable: "File is not readable audio",
  unsupported_format: "Unsupported audio format",
  store_failed: "Storing the audio file failed",
  update_failed: "Updating the track failed",
};

function rejected(code: AttachRejection, detail?: string): AttachResult {
  return {
    status: "rejected",
    code,
    message: detail ? `${REJECTION_MESSAGES[code]}: ${detail}` : REJECTION_MESSAGES[code],
  };
}

type Placement = { filename: string; primary: string; alternate: string | null };

/**
 * Where the file goes and which file ends up primary and alternate. Never over a
 * file this track already uses: an in-place overwrite would also leave the path
 * unchanged and miss the fingerprint trigger.
 */
async function planPlacement(
  input: AttachInput,
  current: string | null,
  extension: string,
  libraryDir: string,
): Promise<Placement> {
  const { track_id, friend_id, policy } = input;
  const naming = input.naming ?? "track_id";
  const stem = safeTrackId(track_id);
  const referenced = new Set<string>(
    current ? [current] : [], // the files the track itself already points at
  );
  for (const alternate of await trackAudioFileRepository.listAlternates(track_id, friend_id)) {
    referenced.add(alternate.filename);
  }

  let filename =
    naming === "unique"
      ? `audio_${Date.now()}_${randomUUID()}.${extension}`
      : `${stem}.${extension}`;
  if (referenced.has(filename)) {
    filename = `${stem}-${randomUUID().slice(0, 8)}.${extension}`;
  }

  let primary = filename;
  let alternate: string | null = null;
  if (naming === "track_id" && policy !== "replace") {
    const present = new Set<string>();
    for (const candidate of [`${stem}.flac`, ...LOSSY_EXTENSIONS.map((e) => stem + e)]) {
      if (await nonEmptyFile(path.join(libraryDir, candidate))) present.add(candidate);
    }
    const plan = planAudioLinks(stem, filename, (name) => present.has(name));
    primary = plan.primary;
    alternate = plan.alternate;
  }
  if (policy === "keep_both_prefer_new" && current && current !== primary && !alternate) {
    alternate = current;
  }
  return { filename, primary, alternate };
}

/** The `applyTrackUpdate` body for this attach. */
function buildUpdateBody(
  input: AttachInput,
  placement: Placement,
  primaryChanged: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    track_id: input.track_id,
    friend_id: input.friend_id,
    audio_source: input.source,
  };
  if (primaryChanged) {
    body.local_audio_url = placement.primary;
    // The provider and its notes describe the primary, so only a new primary carries them.
    body.audio_provider = input.provider ?? null;
    body.audio_provenance = input.provenance ?? null;
  }
  if (placement.alternate) body.alternate_audio_url = placement.alternate;
  return body;
}

/** Delete the file a `replace` displaced, unless another track still uses it. */
async function removeReplaced(
  policy: AttachPolicy,
  current: string | null,
  primary: string,
): Promise<string | null> {
  if (policy !== "replace" || !current || current === primary) return null;
  try {
    if (await trackAudioFileRepository.isReferenced(current)) return null;
    const oldPath = trackAudioMetadataService.resolveAudioFilePath(current);
    if (!oldPath) return null;
    await removeIfPresent(oldPath);
    return current;
  } catch (err) {
    console.warn("Could not remove the replaced audio file:", err);
    return null;
  }
}

/** Run a queueing call; a failure is reported, never thrown. */
async function queueJob(
  label: "analysis" | "cover_art",
  errors: string[],
  create: () => Promise<string>,
): Promise<string | null> {
  try {
    return await create();
  } catch (err) {
    console.error(`Failed to queue ${label} after attach:`, err);
    errors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

type FollowUps = Pick<
  Extract<AttachResult, { status: "attached" }>,
  "analysis_job_id" | "cover_art_job_id" | "queue_errors"
>;

/** Analysis and cover art describe the primary, so they follow a new primary only. */
async function queueFollowUps(
  input: AttachInput,
  primary: string,
  hasArt: boolean,
): Promise<FollowUps> {
  const queue_errors: string[] = [];
  const job = { track_id: input.track_id, friend_id: input.friend_id, local_audio_url: primary };
  const analysis_job_id =
    input.queue?.analysis !== false
      ? await queueJob("analysis", queue_errors, () => redisJobService.createAnalyzeLocalJob(job))
      : null;
  const cover_art_job_id =
    input.queue?.coverArt !== false && !hasArt
      ? await queueJob("cover_art", queue_errors, () => redisJobService.createCoverArtJob(job))
      : null;
  return { analysis_job_id, cover_art_job_id, queue_errors };
}

export const audioAttachService = {
  async attach(input: AttachInput): Promise<AttachResult> {
    const { friend_id, track_id, policy } = input;
    const track = await trackRepository.findTrackByTrackIdAndFriendId(track_id, friend_id);
    if (!track) return rejected("track_not_found");

    const inspected = await inspectAudioFile(input.file);
    if (!inspected.ok) return rejected(inspected.code);
    const { storage } = inspected;

    const current = track.local_audio_url?.trim()
      ? trackAudioMetadataService.normalizeAudioFilename(track.local_audio_url)
      : null;
    if (policy === "fill" && current) return { status: "skipped", reason: "has_audio" };

    const libraryDir = audioLibraryDir();
    const placement = await planPlacement(input, current, storage.extension, libraryDir);
    const { primary, alternate } = placement;

    const dest = path.join(libraryDir, placement.filename);
    try {
      await fs.mkdir(libraryDir, { recursive: true });
      await store(storage, input.file, dest);
    } catch (err) {
      console.error("Storing the audio file failed:", err);
      return rejected("store_failed", String(err));
    }

    const primaryChanged = primary !== current;
    const request =
      input.request ?? new Request("http://localhost/api/tracks", { method: "PATCH" });
    const outcome = await applyTrackUpdate(
      buildUpdateBody(input, placement, primaryChanged),
      request,
    ).catch((err: unknown) => ({
      status: 500,
      body: { error: err instanceof Error ? err.message : String(err) } as Record<string, unknown>,
    }));
    if (outcome.status !== 200) {
      await removeIfPresent(dest);
      return rejected("update_failed", String(outcome.body.error ?? outcome.status));
    }

    // The row has accepted the new file: only now may the old one go.
    const removed = await removeReplaced(policy, current, primary);

    const hasArt = Boolean(track.audio_file_album_art_url?.toString().trim());
    const followUps: FollowUps = primaryChanged
      ? await queueFollowUps(input, primary, hasArt)
      : { analysis_job_id: null, cover_art_job_id: null, queue_errors: [] };

    return {
      status: "attached",
      local_audio_url: primary,
      alternate_audio_url: alternate,
      primary_changed: primaryChanged,
      removed,
      storage,
      ...followUps,
    };
  },
};
