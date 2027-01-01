// What bundle.json says about a seed bundle (#1657): enough for the host to check the restore
// produced the whole sample library, and for a person to see which manifest it was built from.
import { createHash } from "node:crypto";

export function bundleInfo(
  manifest,
  manifestText,
  { audioFiles, coverFiles, bytes, imageTag, now },
) {
  const tracks = manifest.albums.reduce((n, a) => n + a.tracks.length, 0);
  return {
    created: now,
    image_tag: imageTag,
    manifest_sha256: createHash("sha256").update(manifestText).digest("hex"),
    albums: manifest.albums.length,
    tracks,
    audio_files: audioFiles,
    cover_files: coverFiles,
    bytes,
  };
}

/** Problems that mean the bundle is not the whole library, as strings. */
export function bundleProblems(info) {
  const problems = [];
  if (info.audio_files < info.tracks)
    problems.push(`${info.audio_files} audio files for ${info.tracks} tracks`);
  if (info.cover_files < info.albums)
    problems.push(`${info.cover_files} covers for ${info.albums} albums`);
  return problems;
}
