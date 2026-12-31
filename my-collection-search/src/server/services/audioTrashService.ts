import fsp from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type {
  TrackAudioFileFields,
  TrashActionResponse,
  TrashBatch,
  TrashListResponse,
  TrashOrphansBody,
  TrashResponse,
  TrashSkipReason,
} from "@groovenet/contracts";
import { analytics, type ServerTrackOptions } from "@/lib/analytics/server";
import { storageOrphanRepository } from "@/server/repositories/storageOrphanRepository";
import { trackRepository } from "@/server/repositories/trackRepository";
import { trackAudioFileService } from "@/server/services/trackAudioFileService";
import { TrackAudioMetadataService } from "@/server/services/trackAudioMetadataService";
import { audioDir, checkMovable, trashDir } from "@/server/services/audioVolume";
import { listReferences, scanOrphans } from "@/server/services/storageOrphanService";
import { isDraining } from "@/server/services/drainState";

/**
 * The trash for the audio volume (#1719, from #1062 §2).
 *
 * Nothing here unlinks a file except the retention purge and "Empty trash now".
 * A cleanup moves files to `<audio>/.trash/<batch>/files/<original path>` and
 * writes `<batch>/manifest.json` beside them (original path, and for a passed
 * album's file the track it belonged to), so a restore needs nothing but the
 * folder. No table: the trash is the folder, and the manifest is written before
 * the first move, so a crash leaves a batch a restore can still read.
 *
 * Every action re-checks on the server and never trusts the client's list: a
 * file must still be movable (`checkMovable`) and, for a passed album, the album
 * must still be `passed`, the track must still point at the file and be in no
 * playlist (unless the owner named it), and no track outside the selection may
 * use the same file.
 */

const audioService = new TrackAudioMetadataService();

const DEFAULT_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MANIFEST = "manifest.json";
const FILES_DIR = "files";
const BATCH_ID = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-[0-9a-f]{4}$/;

export function retentionDays(): number {
  const parsed = Number(process.env.AUDIO_TRASH_RETENTION_DAYS);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_RETENTION_DAYS;
}

export type ManifestEntry = {
  /** Original path, relative to the audio directory. */
  path: string;
  size_bytes: number;
  kind: "orphan" | "passed";
  role?: "primary" | "alternate";
  track_id?: string;
  friend_id?: number;
  release_id?: string;
  /** The track's `local_audio_url` or alternate filename, as it was stored. */
  audio_ref?: string;
  audio_source?: string | null;
};
type Manifest = { version: 1; created_at: string; entries: ManifestEntry[] };

export function makeBatchId(now: number, suffix = randomBytes(2).toString("hex")): string {
  const stamp = new Date(now)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  return `${stamp}-${suffix}`;
}

/** When a batch folder was made, from its name; null for a folder that is not a batch. */
export function parseBatchId(id: string): number | null {
  const m = BATCH_ID.exec(id);
  if (!m) return null;
  const time = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return Number.isNaN(time) ? null : time;
}

/** The batches whose retention has run out. Folders that are not batches are never selected. */
export function selectExpiredBatches(ids: string[], now: number, days: number): string[] {
  return ids.filter((id) => {
    const created = parseBatchId(id);
    return created !== null && now - created >= days * DAY_MS;
  });
}

const batchPath = (id: string) => path.join(trashDir(), id);

async function readManifest(id: string): Promise<Manifest | null> {
  try {
    const parsed = JSON.parse(await fsp.readFile(path.join(batchPath(id), MANIFEST), "utf8"));
    return Array.isArray(parsed?.entries) ? (parsed as Manifest) : null;
  } catch {
    return null;
  }
}

async function listBatchIds(): Promise<string[]> {
  try {
    const entries = await fsp.readdir(trashDir(), { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && parseBatchId(e.name) !== null)
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

// ── What to move ────────────────────────────────────────────────────────────

type Skip = { target: string; reason: TrashSkipReason };
type PlannedFile = { full: string; rel: string; size: number; entry: ManifestEntry };
type PlannedTrack = {
  track_id: string;
  friend_id: number;
  release_id: string;
  /** Primary first, then each alternate whose file is still on disk. */
  files: PlannedFile[];
  primary: PlannedFile;
};
type Plan = { orphans: PlannedFile[]; tracks: PlannedTrack[]; skipped: Skip[] };

async function planOrphans(
  rels: string[],
  now: number,
  skipped: Skip[],
  claimed: Set<string>,
): Promise<PlannedFile[]> {
  const { referenced } = await listReferences();
  const planned: PlannedFile[] = [];
  for (const rel of new Set(rels)) {
    const check = await checkMovable(rel, now);
    if (!check.ok) {
      skipped.push({ target: rel, reason: check.reason });
      continue;
    }
    if (referenced.has(check.full)) {
      skipped.push({ target: rel, reason: "now_referenced" });
      continue;
    }
    if (claimed.has(check.full)) continue;
    claimed.add(check.full);
    planned.push({
      full: check.full,
      rel: check.rel,
      size: check.size,
      entry: { path: check.rel, size_bytes: check.size, kind: "orphan" },
    });
  }
  return planned;
}

async function planPassed(
  selection: TrashOrphansBody,
  now: number,
  skipped: Skip[],
  claimed: Set<string>,
): Promise<PlannedTrack[]> {
  const only = selection.release_ids;
  const rows = await storageOrphanRepository.listPassedAlbumTracks(only);
  for (const ref of only ?? []) {
    if (!rows.some((r) => r.release_id === ref.release_id && r.friend_id === ref.friend_id)) {
      skipped.push({ target: `${ref.release_id}:${ref.friend_id}`, reason: "not_passed" });
    }
  }
  const allowPlaylist = Boolean(selection.include_playlist_tracks);
  const inPlaylist = new Set(
    (await storageOrphanRepository.listTrackPlaylists(rows)).map(
      (p) => `${p.track_id}:${p.friend_id}`,
    ),
  );
  const altByTrack = new Map<string, string[]>();
  for (const alt of await storageOrphanRepository.listPassedAlternates()) {
    const key = `${alt.track_id}:${alt.friend_id}`;
    altByTrack.set(key, [...(altByTrack.get(key) ?? []), alt.filename]);
  }

  // Files that stay in use: tracks outside the passed albums, and passed tracks that stay.
  const keep = new Set<string>();
  for (const filename of await storageOrphanRepository.listNonPassedFilenames()) {
    const resolved = audioService.resolveAudioFilePath(filename);
    if (resolved) keep.add(resolved);
  }
  const moving: typeof rows = [];
  // What the filtered query returned is what is selected: a second query could disagree
  // with it if an album changed in between.
  const selectedKeys = new Set(rows.map((r) => `${r.track_id}:${r.friend_id}`));
  const everyPassed = await storageOrphanRepository.listPassedAlbumTracks();
  for (const row of everyPassed) {
    const key = `${row.track_id}:${row.friend_id}`;
    const selected = selectedKeys.has(key);
    const inHeldPlaylist = selected && inPlaylist.has(key) && !allowPlaylist;
    if (inHeldPlaylist) skipped.push({ target: row.track_id, reason: "in_playlist" });
    if (!selected || inHeldPlaylist) {
      for (const filename of [row.local_audio_url, ...(altByTrack.get(key) ?? [])]) {
        const resolved = audioService.resolveAudioFilePath(filename);
        if (resolved) keep.add(resolved);
      }
    } else {
      moving.push(row);
    }
  }

  const planned: PlannedTrack[] = [];
  for (const row of moving) {
    const key = `${row.track_id}:${row.friend_id}`;
    const base = {
      kind: "passed" as const,
      track_id: row.track_id,
      friend_id: row.friend_id,
      release_id: row.release_id,
    };
    const refs = [
      { ref: row.local_audio_url, role: "primary" as const },
      ...(altByTrack.get(key) ?? []).map((ref) => ({ ref, role: "alternate" as const })),
    ];
    const files: PlannedFile[] = [];
    let failure: TrashSkipReason | null = null;
    for (const { ref, role } of refs) {
      const resolved = audioService.resolveAudioFilePath(ref);
      if (!resolved) {
        // An alternate that is already gone is just a stale link; a missing primary is #1062's.
        if (role === "primary") failure = "not_found";
        continue;
      }
      if (keep.has(resolved)) {
        failure = "shared_with_other_track";
        break;
      }
      const check = await checkMovable(resolved, now);
      if (!check.ok) {
        failure = check.reason;
        break;
      }
      files.push({
        full: check.full,
        rel: check.rel,
        size: check.size,
        entry: {
          ...base,
          path: check.rel,
          size_bytes: check.size,
          role,
          audio_ref: ref,
          audio_source: role === "primary" ? row.audio_source : null,
        },
      });
    }
    if (failure || files.length === 0 || files[0].entry.role !== "primary") {
      skipped.push({ target: row.track_id, reason: failure ?? "not_found" });
      continue;
    }
    planned.push({
      track_id: row.track_id,
      friend_id: row.friend_id,
      release_id: row.release_id,
      files,
      primary: files[0],
    });
    for (const file of files) claimed.add(file.full);
  }
  return planned;
}

async function buildPlan(selection: TrashOrphansBody, now: number): Promise<Plan> {
  const skipped: Skip[] = [];
  const claimed = new Set<string>();
  const wantsPassed = selection.release_ids !== undefined || selection.all_passed;
  const tracks = wantsPassed ? await planPassed(selection, now, skipped, claimed) : [];
  let orphans: PlannedFile[] = [];
  if (!wantsPassed) {
    const rels = selection.paths ?? (await scanOrphans(now)).files.map((f) => f.path);
    orphans = await planOrphans(rels, now, skipped, claimed);
  }
  return { orphans, tracks, skipped };
}

function summarise(plan: Plan, dryRun: boolean, batchId: string | null): TrashResponse {
  const files = new Map<string, number>();
  for (const f of plan.orphans) files.set(f.full, f.size);
  for (const t of plan.tracks) for (const f of t.files) files.set(f.full, f.size);
  return {
    dry_run: dryRun,
    batch_id: batchId,
    files: files.size,
    size_bytes: [...files.values()].reduce((n, size) => n + size, 0),
    albums: new Set(plan.tracks.map((t) => `${t.release_id}:${t.friend_id}`)).size,
    tracks_unlinked: plan.tracks.length,
    skipped: plan.skipped,
  };
}

// ── Move ────────────────────────────────────────────────────────────────────

export async function moveToTrash(
  selection: TrashOrphansBody,
  options: { now?: number; track?: ServerTrackOptions } = {},
): Promise<TrashResponse> {
  const now = options.now ?? Date.now();
  const plan = await buildPlan(selection, now);
  if (selection.dry_run) return summarise(plan, true, null);

  const everyFile = new Map<string, PlannedFile>();
  for (const f of plan.orphans) everyFile.set(f.full, f);
  for (const t of plan.tracks) for (const f of t.files) everyFile.set(f.full, f);
  if (everyFile.size === 0) return summarise(plan, false, null);

  const id = makeBatchId(now);
  const dir = batchPath(id);
  const entries = [...everyFile.values()].map((f) => f.entry);
  const writeManifest = (list: ManifestEntry[]) =>
    fsp.writeFile(
      path.join(dir, MANIFEST),
      JSON.stringify({ version: 1, created_at: new Date(now).toISOString(), entries: list }),
    );
  await fsp.mkdir(dir, { recursive: true });
  await writeManifest(entries);

  const moved = new Set<string>();
  for (const file of everyFile.values()) {
    const dest = path.join(dir, FILES_DIR, file.rel);
    try {
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.rename(file.full, dest);
      moved.add(file.full);
    } catch (error) {
      console.error("[audio-trash] could not move a file:", error);
      plan.skipped.push({ target: file.rel, reason: "move_failed" });
    }
  }
  if (moved.size < everyFile.size) {
    const kept = [...everyFile.values()].filter((f) => moved.has(f.full)).map((f) => f.entry);
    if (kept.length > 0) await writeManifest(kept);
  }
  if (moved.size === 0) {
    await fsp.rm(dir, { recursive: true, force: true });
    return summarise({ ...plan, orphans: [], tracks: [] }, false, null);
  }

  // A track is unlinked only when its primary file made it into the trash.
  const unlinked: PlannedTrack[] = [];
  for (const track of plan.tracks) {
    if (!moved.has(track.primary.full)) continue;
    await trackRepository.updateTrackFields({
      track_id: track.track_id,
      friend_id: track.friend_id,
      local_audio_url: null,
    });
    await storageOrphanRepository.removeAlternates(track);
    unlinked.push(track);
  }
  const done: Plan = {
    orphans: plan.orphans.filter((f) => moved.has(f.full)),
    tracks: unlinked.map((t) => ({ ...t, files: t.files.filter((f) => moved.has(f.full)) })),
    skipped: plan.skipped,
  };
  const result = summarise(done, false, id);
  analytics.track(
    "audio_trash_moved",
    {
      orphan_files: done.orphans.length,
      passed_albums: result.albums,
      tracks_unlinked: result.tracks_unlinked,
      files: result.files,
      size_bytes: result.size_bytes,
      skipped: result.skipped.length,
    },
    options.track,
  );
  return result;
}

// ── List, restore, empty, purge ─────────────────────────────────────────────

export async function listTrash(): Promise<TrashListResponse> {
  const batches: TrashBatch[] = [];
  for (const id of await listBatchIds()) {
    const manifest = await readManifest(id);
    if (!manifest) continue;
    batches.push({
      id,
      created_at: new Date(parseBatchId(id) ?? 0).toISOString(),
      file_count: manifest.entries.length,
      size_bytes: manifest.entries.reduce((n, e) => n + e.size_bytes, 0),
      orphan_files: manifest.entries.filter((e) => e.kind === "orphan").length,
      passed_files: manifest.entries.filter((e) => e.kind === "passed").length,
    });
  }
  return {
    retention_days: retentionDays(),
    file_count: batches.reduce((n, b) => n + b.file_count, 0),
    size_bytes: batches.reduce((n, b) => n + b.size_bytes, 0),
    batches,
  };
}

const exists = (p: string) =>
  fsp.lstat(p).then(
    () => true,
    () => false,
  );

/**
 * Puts a batch (or every batch) back at the original paths, where those are still
 * free. A passed album's primary file also links its track again, if the track
 * still has no file; its alternates follow.
 */
export async function restoreTrash(
  batchId: string | undefined,
  options: { track?: ServerTrackOptions } = {},
): Promise<TrashActionResponse> {
  const root = audioDir();
  const ids = batchId ? [batchId] : await listBatchIds();
  const result: TrashActionResponse = {
    action: "restore",
    files: 0,
    size_bytes: 0,
    tracks_relinked: 0,
    skipped: [],
  };
  for (const id of ids) {
    if (parseBatchId(id) === null) continue; // never a path the client made up
    const manifest = await readManifest(id);
    if (!manifest) continue;
    const dir = batchPath(id);
    const left: ManifestEntry[] = [];
    const restoredPrimaries = new Map<string, string>();
    // Primaries first, so an alternate links to a track that has its file back.
    const ordered = [...manifest.entries].sort(
      (a, b) => Number(a.role === "alternate") - Number(b.role === "alternate"),
    );
    for (const entry of ordered) {
      const dest = path.resolve(root, entry.path);
      const src = path.join(dir, FILES_DIR, entry.path);
      if (!dest.startsWith(root + path.sep) || dest.startsWith(trashDir() + path.sep)) {
        result.skipped.push({ path: entry.path, reason: "missing" });
        continue; // a manifest edited to point outside the volume
      }
      if (!(await exists(src))) {
        result.skipped.push({ path: entry.path, reason: "missing" });
        continue;
      }
      if (await exists(dest)) {
        result.skipped.push({ path: entry.path, reason: "path_taken" });
        left.push(entry);
        continue;
      }
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.rename(src, dest);
      result.files += 1;
      result.size_bytes += entry.size_bytes;

      if (entry.kind !== "passed" || !entry.track_id || entry.friend_id === undefined) continue;
      const track = { track_id: entry.track_id, friend_id: entry.friend_id };
      const key = `${track.track_id}:${track.friend_id}`;
      if (entry.role === "alternate") {
        const primary = restoredPrimaries.get(key);
        if (primary && entry.audio_ref) {
          await trackAudioFileService
            .linkAlternate({ ...track, local_audio_url: primary }, entry.audio_ref)
            .catch((error) => console.error("[audio-trash] could not relink an alternate:", error));
        }
        continue;
      }
      if (await storageOrphanRepository.trackHasNoFile(track)) {
        try {
          await trackRepository.updateTrackFields({
            ...track,
            local_audio_url: entry.audio_ref ?? entry.path,
            audio_source: (entry.audio_source ?? undefined) as TrackAudioFileFields["audio_source"],
          });
          restoredPrimaries.set(key, entry.audio_ref ?? entry.path);
          result.tracks_relinked += 1;
        } catch (error) {
          console.error("[audio-trash] could not relink a track:", error);
        }
      }
    }
    if (left.length === 0) await fsp.rm(dir, { recursive: true, force: true });
    else
      await fsp.writeFile(path.join(dir, MANIFEST), JSON.stringify({ ...manifest, entries: left }));
  }
  analytics.track(
    "audio_trash_restored",
    {
      files: result.files,
      size_bytes: result.size_bytes,
      tracks_relinked: result.tracks_relinked,
      skipped: result.skipped.length,
    },
    options.track,
  );
  return result;
}

async function removeBatches(
  ids: string[],
): Promise<{ batches: number; files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  for (const id of ids) {
    const manifest = await readManifest(id);
    files += manifest?.entries.length ?? 0;
    bytes += manifest?.entries.reduce((n, e) => n + e.size_bytes, 0) ?? 0;
    await fsp.rm(batchPath(id), { recursive: true, force: true });
  }
  return { batches: ids.length, files, bytes };
}

/** "Empty trash now": every batch, for good. */
export async function emptyTrash(
  options: { track?: ServerTrackOptions } = {},
): Promise<TrashActionResponse> {
  const removed = await removeBatches(await listBatchIds());
  analytics.track(
    "audio_trash_removed",
    {
      reason: "emptied",
      batches: removed.batches,
      files: removed.files,
      size_bytes: removed.bytes,
    },
    options.track,
  );
  return {
    action: "empty",
    files: removed.files,
    size_bytes: removed.bytes,
    tracks_relinked: 0,
    skipped: [],
  };
}

/** Removes the batches past retention. Safe in both app colours: `rm -f` of a gone batch is a no-op. */
export async function purgeExpiredTrash(now = Date.now()): Promise<number> {
  const expired = selectExpiredBatches(await listBatchIds(), now, retentionDays());
  if (expired.length === 0) return 0;
  const removed = await removeBatches(expired);
  analytics.track(
    "audio_trash_removed",
    { reason: "purged", batches: removed.batches, files: removed.files, size_bytes: removed.bytes },
    { source: "pipeline" },
  );
  return removed.batches;
}

const GLOBAL_PURGE_KEY = "__groovenetAudioTrashPurgeStarted";

/** Hourly purge of expired trash (#1719); skips while this process drains (#1477). */
export function startAudioTrashPurge(): void {
  const g = globalThis as typeof globalThis & { [GLOBAL_PURGE_KEY]?: boolean };
  if (g[GLOBAL_PURGE_KEY]) return;
  g[GLOBAL_PURGE_KEY] = true;
  const tick = () => {
    if (isDraining()) return;
    purgeExpiredTrash().catch((error) => console.error("[audio-trash] purge failed:", error));
  };
  setTimeout(tick, 60_000).unref?.();
  setInterval(tick, 60 * 60 * 1000).unref?.();
  console.log("[audio-trash] purge started");
}
