/**
 * Which file is a track's primary and which its alternate (#1310), ported from
 * `plan_audio_links` in `download-worker/worker/jobs/download.py`.
 *
 * FLAC is primary whenever it exists: a lossless download keeps an AAC already
 * sitting beside it, and an AAC download never replaces an existing FLAC. The
 * other file is linked as the alternate, so neither is orphaned or clobbered.
 * Files are named `<track_id>.<ext>`, which is how a sibling is found.
 */
export const LOSSY_EXTENSIONS = [".m4a", ".mp3", ".aac"] as const;

export type AudioLinkPlan = { primary: string; alternate: string | null };

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot <= 0 ? "" : filename.slice(dot).toLowerCase();
}

/**
 * `hasFile(name)` says whether the library holds a non-empty audio file of that
 * name: an empty file is not a copy.
 */
export function planAudioLinks(
  trackId: string,
  newFilename: string,
  hasFile: (filename: string) => boolean,
): AudioLinkPlan {
  if (extensionOf(newFilename) === ".flac") {
    for (const ext of LOSSY_EXTENSIONS) {
      const candidate = `${trackId}${ext}`;
      if (hasFile(candidate)) return { primary: newFilename, alternate: candidate };
    }
    return { primary: newFilename, alternate: null };
  }
  const flac = `${trackId}.flac`;
  if (hasFile(flac)) return { primary: flac, alternate: newFilename };
  return { primary: newFilename, alternate: null };
}
