import fsp from "node:fs/promises";
import path from "node:path";
import { ingestDir } from "@/server/services/ingestSweeperService";

/**
 * The audio volume (`AUDIO_DIR`, `/app/audio`) as the storage tools see it: what
 * lives there, what they never enter, and whether one file may be moved.
 * Shared by the orphan scan (#1052) and the trash (#1719).
 */

export const AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".m4a",
  ".aac",
  ".flac",
  ".wav",
  ".aif",
  ".aiff",
  ".ogg",
  ".opus",
  ".wma",
  ".alac",
]);

/** A file written this recently may still be a download in flight. */
export const RECENT_MS = 2 * 60 * 1000;

/** Where trashed files wait to be purged, inside the audio volume. */
export const TRASH_DIRNAME = ".trash";

export function audioDir(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.AUDIO_DIR || "/app/audio");
}

export function trashDir(): string {
  return path.join(audioDir(), TRASH_DIRNAME);
}

/** Directories other services own, plus the trash, which a scan of the volume never enters. */
export function excludedDirs(): string[] {
  return [
    ingestDir(),
    process.env.SET_RECORDINGS_DIR || "/app/set-recordings",
    "/app/downloads", // temp and in-progress downloads
    trashDir(),
  ].map((dir) => path.resolve(/* turbopackIgnore: true */ dir));
}

export type DiskFile = { full: string; size: number; mtimeMs: number };

/** Every audio file under `root` that is not in an excluded directory or still being written. */
export async function walk(
  root: string,
  excluded: string[],
  now: number,
  out: DiskFile[],
): Promise<void> {
  let entries;
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return; // the volume may not be mounted
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      if (excluded.includes(full)) continue;
      await walk(full, excluded, now, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
    const stat = await fsp.stat(full);
    if (now - stat.mtimeMs < RECENT_MS) continue;
    out.push({ full, size: stat.size, mtimeMs: stat.mtimeMs });
  }
}

export type MovableReason =
  "not_found" | "outside_audio_dir" | "recently_modified" | "not_an_audio_file";

export type MovableCheck =
  | { ok: true; full: string; rel: string; size: number; mtimeMs: number }
  | { ok: false; reason: MovableReason };

/**
 * May this file be moved to the trash right now? A file is movable only when it is
 * a regular audio file (not a symlink) whose real path, after resolving `..` and
 * symlinked directories, is under the audio directory and outside every directory
 * another service owns, and it was not written in the last few minutes.
 *
 * `candidate` is an absolute path or one relative to the audio directory.
 */
export async function checkMovable(candidate: string, now = Date.now()): Promise<MovableCheck> {
  const root = audioDir();
  const full = path.resolve(/* turbopackIgnore: true */ root, candidate);
  if (full !== root && !full.startsWith(root + path.sep)) {
    return { ok: false, reason: "outside_audio_dir" };
  }
  let stat;
  try {
    stat = await fsp.lstat(full);
  } catch {
    return { ok: false, reason: "not_found" };
  }
  if (stat.isSymbolicLink()) return { ok: false, reason: "outside_audio_dir" };
  if (!stat.isFile()) return { ok: false, reason: "not_found" };

  // A parent directory may be a symlink out of the volume.
  let realRoot: string;
  let realFile: string;
  try {
    realRoot = await fsp.realpath(root);
    realFile = await fsp.realpath(full);
  } catch {
    return { ok: false, reason: "not_found" };
  }
  if (!realFile.startsWith(realRoot + path.sep)) {
    return { ok: false, reason: "outside_audio_dir" };
  }
  const excluded = excludedDirs();
  if (excluded.some((dir) => full === dir || full.startsWith(dir + path.sep))) {
    return { ok: false, reason: "outside_audio_dir" };
  }
  if (!AUDIO_EXTENSIONS.has(path.extname(full).toLowerCase())) {
    return { ok: false, reason: "not_an_audio_file" };
  }
  if (now - stat.mtimeMs < RECENT_MS) return { ok: false, reason: "recently_modified" };
  return { ok: true, full, rel: path.relative(root, full), size: stat.size, mtimeMs: stat.mtimeMs };
}
