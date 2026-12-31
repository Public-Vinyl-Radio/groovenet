import fsp from "node:fs/promises";
import path from "node:path";
import type {
  MissingFileTrack,
  OrphanFile,
  OrphanScanStartResponse,
  OrphansResponse,
  PassedAlbum,
} from "@groovenet/contracts";
import { storageOrphanRepository } from "@/server/repositories/storageOrphanRepository";
import { TrackAudioMetadataService } from "@/server/services/trackAudioMetadataService";
import { audioDir, excludedDirs, walk, type DiskFile } from "@/server/services/audioVolume";

/**
 * Orphan scan of the audio volume (#1052). It only lists; moving files to the
 * trash is `audioTrashService` (#1719).
 *
 * - **Files with no track**: audio files under `AUDIO_DIR` that no track's
 *   `local_audio_url` resolves to.
 * - **Tracks pointing at missing files**: tracks whose `local_audio_url` does
 *   not resolve to a file.
 *
 * - **Audio for passed albums** (#1719): files that tracks of `passed` albums
 *   (taken off the wantlist) still point at, grouped per album.
 *
 * Both sides use `TrackAudioMetadataService.resolveAudioFilePath`, so "points
 * at" means exactly what playback and metadata reads mean.
 */

const YIELD_EVERY = 200;

const GLOBAL_RUNNING_KEY = "__groovenetStorageOrphanScanRunning";
type GlobalWithScan = typeof globalThis & { [GLOBAL_RUNNING_KEY]?: boolean };

const audioService = new TrackAudioMetadataService();

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Every file some track points at, as its primary or as a linked alternate
 * (the AAC beside a FLAC, #1310), plus the tracks whose primary is missing.
 */
export async function listReferences(): Promise<{
  referenced: Set<string>;
  missing: MissingFileTrack[];
}> {
  const referenced = new Set<string>();
  const missing: MissingFileTrack[] = [];
  const rows = await storageOrphanRepository.listTracksWithAudio();
  for (const [i, row] of rows.entries()) {
    if (i % YIELD_EVERY === 0) await yieldToEventLoop();
    const resolved = audioService.resolveAudioFilePath(row.local_audio_url);
    if (resolved) referenced.add(resolved);
    else missing.push(row);
  }
  for (const filename of await storageOrphanRepository.listAlternateFilenames()) {
    const resolved = audioService.resolveAudioFilePath(filename);
    if (resolved) referenced.add(resolved);
  }
  return { referenced, missing };
}

/** Passed albums' audio, one entry per album, sizes from stat (#1719). */
export async function scanPassedAlbums(): Promise<PassedAlbum[]> {
  const rows = await storageOrphanRepository.listPassedAlbumTracks();
  if (rows.length === 0) return [];
  const alternates = await storageOrphanRepository.listPassedAlternates();
  const stillUsed = new Set<string>();
  for (const filename of await storageOrphanRepository.listNonPassedFilenames()) {
    const resolved = audioService.resolveAudioFilePath(filename);
    if (resolved) stillUsed.add(resolved);
  }
  const playlists = await storageOrphanRepository.listTrackPlaylists(rows);
  const altByTrack = new Map<string, string[]>();
  for (const alt of alternates) {
    const key = `${alt.track_id}:${alt.friend_id}`;
    altByTrack.set(key, [...(altByTrack.get(key) ?? []), alt.filename]);
  }
  const playlistsByTrack = new Map<string, Set<string>>();
  for (const entry of playlists) {
    const key = `${entry.track_id}:${entry.friend_id}`;
    playlistsByTrack.set(key, (playlistsByTrack.get(key) ?? new Set()).add(entry.name));
  }

  const albums = new Map<string, PassedAlbum & { names: Set<string>; seen: Set<string> }>();
  for (const [i, row] of rows.entries()) {
    if (i % YIELD_EVERY === 0) await yieldToEventLoop();
    const trackKey = `${row.track_id}:${row.friend_id}`;
    const filenames = [row.local_audio_url, ...(altByTrack.get(trackKey) ?? [])];
    let hasFile = false;
    let album = albums.get(`${row.release_id}:${row.friend_id}`);
    for (const filename of filenames) {
      const resolved = audioService.resolveAudioFilePath(filename);
      // A file a track outside the passed albums also uses is not this album's to free.
      if (!resolved || stillUsed.has(resolved)) continue;
      album ??= {
        release_id: row.release_id,
        friend_id: row.friend_id,
        title: row.album_title,
        artist: row.album_artist,
        cover_url: row.album_thumbnail || null,
        passed_at: row.passed_at ? new Date(row.passed_at).toISOString() : null,
        track_count: 0,
        file_count: 0,
        size_bytes: 0,
        playlist_track_count: 0,
        playlists: [],
        names: new Set(),
        seen: new Set(),
      };
      albums.set(`${row.release_id}:${row.friend_id}`, album);
      if (album.seen.has(resolved)) {
        hasFile = true; // another track of the album shares it: counted once, still a track with audio
        continue;
      }
      album.seen.add(resolved);
      try {
        album.size_bytes += (await fsp.stat(resolved)).size;
      } catch {
        continue; // vanished since it resolved
      }
      album.file_count += 1;
      hasFile = true;
    }
    if (album && hasFile) {
      album.track_count += 1;
      const names = playlistsByTrack.get(trackKey);
      if (names) {
        album.playlist_track_count += 1;
        for (const name of names) album.names.add(name);
      }
    }
  }
  return [...albums.values()]
    .filter((album) => album.file_count > 0)
    .map(({ names, seen: _seen, ...album }) => ({ ...album, playlists: [...names].slice(0, 5) }))
    .sort(
      (a, b) =>
        b.size_bytes - a.size_bytes ||
        `${a.artist}${a.title}`.localeCompare(`${b.artist}${b.title}`),
    );
}

export type OrphanScanResult = {
  files: OrphanFile[];
  tracks: MissingFileTrack[];
  passedAlbums: PassedAlbum[];
};

/** Runs one scan and returns the lists. Does not persist. */
export async function scanOrphans(now = Date.now()): Promise<OrphanScanResult> {
  const root = audioDir();
  const onDisk: DiskFile[] = [];
  await walk(root, excludedDirs(), now, onDisk);

  const { referenced, missing } = await listReferences();
  const files: OrphanFile[] = onDisk
    .filter((file) => !referenced.has(file.full))
    .map((file) => ({
      path: path.relative(root, file.full),
      size_bytes: file.size,
      modified_at: new Date(file.mtimeMs).toISOString(),
    }))
    .sort((a, b) => b.size_bytes - a.size_bytes || a.path.localeCompare(b.path));
  return { files, tracks: missing, passedAlbums: await scanPassedAlbums() };
}

function isRunning(): boolean {
  return Boolean((globalThis as GlobalWithScan)[GLOBAL_RUNNING_KEY]);
}

async function runAndStore(): Promise<void> {
  const started = Date.now();
  try {
    const result = await scanOrphans(started);
    await storageOrphanRepository.saveResult({
      scannedAt: new Date(),
      durationMs: Date.now() - started,
      ...result,
    });
  } catch (error) {
    console.error("[storage] orphan scan failed:", error);
    await storageOrphanRepository
      .saveError(error instanceof Error ? error.message : String(error))
      .catch((e) => console.error("[storage] could not record scan error:", e));
  } finally {
    (globalThis as GlobalWithScan)[GLOBAL_RUNNING_KEY] = false;
  }
}

/** Starts a background scan unless one is already running. */
export function startOrphanScan(): OrphanScanStartResponse {
  if (isRunning()) return { started: false, running: true };
  (globalThis as GlobalWithScan)[GLOBAL_RUNNING_KEY] = true;
  void runAndStore();
  return { started: true, running: true };
}

export async function getOrphans(query: {
  limit: number;
  files_offset: number;
  tracks_offset: number;
  passed_offset?: number;
}): Promise<OrphansResponse> {
  const { limit } = query;
  const stored = await storageOrphanRepository.getPage(
    limit,
    query.files_offset,
    query.tracks_offset,
    query.passed_offset ?? 0,
  );
  const empty = (offset: number) => ({ items: [], total: 0, limit, offset });
  if (!stored) {
    return {
      running: isRunning(),
      last_scan: null,
      last_error: null,
      files: empty(query.files_offset),
      tracks: empty(query.tracks_offset),
      passed_albums: empty(query.passed_offset ?? 0),
    };
  }
  return {
    running: isRunning(),
    last_scan: stored.scanned_at
      ? {
          scanned_at: stored.scanned_at.toISOString(),
          duration_ms: stored.duration_ms ?? 0,
          orphan_file_count: stored.files_total,
          orphan_file_bytes: await storageOrphanRepository.getFileBytes(),
          missing_track_count: stored.tracks_total,
          passed_album_count: stored.passed_total,
          passed_file_count: stored.passed_files,
          passed_bytes: stored.passed_bytes,
        }
      : null,
    last_error: stored.error,
    files: {
      items: stored.files,
      total: stored.files_total,
      limit,
      offset: query.files_offset,
    },
    tracks: {
      items: stored.tracks,
      total: stored.tracks_total,
      limit,
      offset: query.tracks_offset,
    },
    passed_albums: {
      items: stored.passed_albums,
      total: stored.passed_total,
      limit,
      offset: query.passed_offset ?? 0,
    },
  };
}
