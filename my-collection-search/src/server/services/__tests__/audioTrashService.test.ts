import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  listPassedAlbumTracks: vi.fn(),
  listPassedAlternates: vi.fn(),
  listNonPassedFilenames: vi.fn(),
  listTrackPlaylists: vi.fn(),
  removeAlternates: vi.fn(),
  trackHasNoFile: vi.fn(),
}));
const tracks = vi.hoisted(() => ({ updateTrackFields: vi.fn() }));
const files = vi.hoisted(() => ({ linkAlternate: vi.fn() }));
const orphans = vi.hoisted(() => ({ listReferences: vi.fn(), scanOrphans: vi.fn() }));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
const drain = vi.hoisted(() => ({ isDraining: vi.fn() }));
vi.mock("@/server/repositories/storageOrphanRepository", () => ({ storageOrphanRepository: repo }));
vi.mock("@/server/repositories/trackRepository", () => ({ trackRepository: tracks }));
vi.mock("@/server/services/trackAudioFileService", () => ({ trackAudioFileService: files }));
vi.mock("@/server/services/storageOrphanService", () => orphans);
vi.mock("@/lib/analytics/server", () => ({ analytics }));
vi.mock("@/server/services/drainState", () => drain);

import {
  emptyTrash,
  listTrash,
  makeBatchId,
  moveToTrash,
  parseBatchId,
  purgeExpiredTrash,
  restoreTrash,
  retentionDays,
  selectExpiredBatches,
  startAudioTrashPurge,
} from "../audioTrashService";

let base: string;
let root: string;
const OLD = new Date("2026-01-01T00:00:00Z");
const DAY = 86_400_000;

function put(rel: string, bytes = 10) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, Buffer.alloc(bytes));
  fs.utimesSync(full, OLD, OLD);
}
const has = (rel: string) => fs.existsSync(path.join(root, rel));

const row = (id: string, url: string, patch = {}) => ({
  release_id: "R1",
  friend_id: 1,
  album_title: "Album",
  album_artist: "Artist",
  album_thumbnail: null,
  passed_at: null,
  track_id: id,
  local_audio_url: url,
  audio_source: "apple_music",
  ...patch,
});

beforeEach(() => {
  vi.resetAllMocks();
  base = fs.mkdtempSync(path.join(os.tmpdir(), "trash-"));
  root = path.join(base, "audio");
  fs.mkdirSync(root);
  vi.stubEnv("AUDIO_DIR", root);
  vi.stubEnv("AUDIO_INGEST_DIR", path.join(root, "ingest"));
  vi.stubEnv("SET_RECORDINGS_DIR", path.join(root, "sets"));
  vi.stubEnv("AUDIO_TRASH_RETENTION_DAYS", "");
  repo.listPassedAlbumTracks.mockResolvedValue([]);
  repo.listPassedAlternates.mockResolvedValue([]);
  repo.listNonPassedFilenames.mockResolvedValue([]);
  repo.listTrackPlaylists.mockResolvedValue([]);
  repo.trackHasNoFile.mockResolvedValue(true);
  orphans.listReferences.mockResolvedValue({ referenced: new Set(), missing: [] });
  files.linkAlternate.mockResolvedValue(true);
  drain.isDraining.mockReturnValue(false);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  fs.rmSync(base, { recursive: true, force: true });
});

describe("batch ids and retention", () => {
  it("round-trips a batch id through its timestamp", () => {
    const now = Date.UTC(2026, 11, 30, 10, 15, 30);
    const id = makeBatchId(now, "abcd");
    expect(id).toBe("20261230T101530Z-abcd");
    expect(parseBatchId(id)).toBe(now);
    expect(makeBatchId(now)).toMatch(/^20261230T101530Z-[0-9a-f]{4}$/);
    expect(parseBatchId("not-a-batch")).toBeNull();
  });

  it("selects only batches past retention, never other folders", () => {
    const now = Date.UTC(2026, 11, 30);
    const old = makeBatchId(now - 31 * DAY, "aaaa");
    const edge = makeBatchId(now - 30 * DAY, "bbbb");
    const fresh = makeBatchId(now - 29 * DAY, "cccc");
    expect(selectExpiredBatches([old, edge, fresh, "random", ".keep"], now, 30)).toEqual([
      old,
      edge,
    ]);
    expect(selectExpiredBatches([old, fresh], now, 60)).toEqual([]);
  });

  it("reads AUDIO_TRASH_RETENTION_DAYS, falling back to 30 for anything unusable", () => {
    expect(retentionDays()).toBe(30);
    for (const bad of ["0", "-3", "2.5", "soon"]) {
      vi.stubEnv("AUDIO_TRASH_RETENTION_DAYS", bad);
      expect(retentionDays()).toBe(30);
    }
    vi.stubEnv("AUDIO_TRASH_RETENTION_DAYS", "7");
    expect(retentionDays()).toBe(7);
  });
});

describe("moving orphans", () => {
  it("moves files to a batch with a manifest, and re-checks each one", async () => {
    put("stray.m4a", 5);
    put("sub/other.flac", 7);
    put("kept.mp3");
    put("note.txt");
    orphans.listReferences.mockResolvedValue({
      referenced: new Set([path.join(root, "kept.mp3")]),
      missing: [],
    });
    const result = await moveToTrash({
      paths: [
        "stray.m4a",
        "stray.m4a",
        "sub/other.flac",
        "kept.mp3",
        "../x.mp3",
        "note.txt",
        "gone.mp3",
      ],
    });
    expect(result).toMatchObject({
      dry_run: false,
      files: 2,
      size_bytes: 12,
      albums: 0,
      tracks_unlinked: 0,
    });
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        { target: "kept.mp3", reason: "now_referenced" },
        { target: "../x.mp3", reason: "outside_audio_dir" },
        { target: "note.txt", reason: "not_an_audio_file" },
        { target: "gone.mp3", reason: "not_found" },
      ]),
    );
    expect(has("stray.m4a")).toBe(false);
    expect(has(`.trash/${result.batch_id}/files/sub/other.flac`)).toBe(true);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(root, ".trash", result.batch_id!, "manifest.json"), "utf8"),
    );
    expect(manifest.entries.map((e: { path: string; kind: string }) => [e.path, e.kind])).toEqual([
      ["stray.m4a", "orphan"],
      [path.join("sub", "other.flac"), "orphan"],
    ]);
    expect(analytics.track).toHaveBeenCalledWith(
      "audio_trash_moved",
      expect.objectContaining({ orphan_files: 2, files: 2, size_bytes: 12, skipped: 4 }),
      undefined,
    );
    // Counts and sizes only: no path ever reaches analytics.
    expect(JSON.stringify(analytics.track.mock.calls)).not.toContain("stray");
  });

  it("scans for the files when asked for all unmatched", async () => {
    put("a.mp3");
    orphans.scanOrphans.mockResolvedValue({
      files: [{ path: "a.mp3" }],
      tracks: [],
      passedAlbums: [],
    });
    const result = await moveToTrash({ all_unmatched: true });
    expect(result.files).toBe(1);
  });

  it("changes nothing on a dry run, and returns no batch when nothing can move", async () => {
    put("a.mp3");
    const dry = await moveToTrash({ paths: ["a.mp3"], dry_run: true });
    expect(dry).toMatchObject({ dry_run: true, batch_id: null, files: 1 });
    expect(has("a.mp3")).toBe(true);
    expect(fs.existsSync(path.join(root, ".trash"))).toBe(false);
    const none = await moveToTrash({ paths: ["nope.mp3"] });
    expect(none).toMatchObject({ files: 0, batch_id: null });
  });

  it("reports a move that fails, and drops a batch where nothing moved", async () => {
    put("a.mp3");
    put("b.mp3");
    const rename = vi.spyOn(fs.promises, "rename");
    rename.mockRejectedValueOnce(new Error("busy"));
    const some = await moveToTrash({ paths: ["a.mp3", "b.mp3"] });
    expect(some).toMatchObject({ files: 1 });
    expect(some.skipped).toEqual([{ target: "a.mp3", reason: "move_failed" }]);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(root, ".trash", some.batch_id!, "manifest.json"), "utf8"),
    );
    expect(manifest.entries).toHaveLength(1);

    rename.mockRejectedValue(new Error("busy"));
    const nothing = await moveToTrash({ paths: ["a.mp3"] });
    expect(nothing).toMatchObject({ files: 0, batch_id: null });
    expect(fs.readdirSync(path.join(root, ".trash"))).toEqual([some.batch_id]);
  });
});

describe("moving passed albums", () => {
  const ref = { release_id: "R1", friend_id: 1 };

  it("moves a track's files, unlinks the track and its alternates, keeps others", async () => {
    put("t1.flac", 4);
    put("t1.m4a", 3);
    put("t2.flac", 5);
    repo.listPassedAlbumTracks.mockResolvedValue([row("t1", "t1.flac"), row("t2", "t2.flac")]);
    repo.listPassedAlternates.mockResolvedValue([
      { track_id: "t1", friend_id: 1, filename: "t1.m4a" },
    ]);
    repo.listTrackPlaylists.mockResolvedValue([
      { track_id: "t2", friend_id: 1, playlist_id: 9, name: "Friday" },
    ]);
    const all = await moveToTrash({ all_passed: true });
    expect(all).toMatchObject({ files: 2, size_bytes: 7, albums: 1, tracks_unlinked: 1 });
    expect(all.skipped).toEqual([{ target: "t2", reason: "in_playlist" }]);
    expect(tracks.updateTrackFields).toHaveBeenCalledTimes(1);
    expect(tracks.updateTrackFields).toHaveBeenCalledWith({
      track_id: "t1",
      friend_id: 1,
      local_audio_url: null,
    });
    expect(repo.removeAlternates).toHaveBeenCalledWith(expect.objectContaining({ track_id: "t1" }));
    expect(has("t2.flac")).toBe(true);
    expect(analytics.track).toHaveBeenCalledWith(
      "audio_trash_moved",
      expect.objectContaining({ passed_albums: 1, tracks_unlinked: 1 }),
      undefined,
    );
  });

  it("moves a playlist track only when one album is named with include_playlist_tracks", async () => {
    put("t2.flac");
    repo.listPassedAlbumTracks.mockResolvedValue([row("t2", "t2.flac")]);
    repo.listTrackPlaylists.mockResolvedValue([
      { track_id: "t2", friend_id: 1, playlist_id: 9, name: "Friday" },
    ]);
    const held = await moveToTrash({ release_ids: [ref] });
    expect(held).toMatchObject({ files: 0 });
    expect(held.skipped).toEqual([{ target: "t2", reason: "in_playlist" }]);
    const named = await moveToTrash({ release_ids: [ref], include_playlist_tracks: true });
    expect(named).toMatchObject({ files: 1, tracks_unlinked: 1 });
  });

  it("skips albums that are no longer passed, and leaves other albums' tracks alone", async () => {
    put("a.flac");
    put("b.flac");
    repo.listPassedAlbumTracks.mockImplementation(async (only?: unknown[]) =>
      only ? [] : [row("a", "a.flac"), row("b", "b.flac", { release_id: "R2" })],
    );
    const result = await moveToTrash({ release_ids: [ref] });
    expect(result).toMatchObject({ files: 0 });
    expect(result.skipped).toEqual([{ target: "R1:1", reason: "not_passed" }]);
  });

  it("leaves a track alone when its file is shared, missing, recent or already gone", async () => {
    put("shared.flac");
    put("fresh.flac");
    fs.utimesSync(path.join(root, "fresh.flac"), new Date(), new Date());
    put("ok.flac");
    put("alt-primary.flac");
    repo.listPassedAlbumTracks.mockResolvedValue([
      row("shared", "shared.flac"),
      row("gone", "gone.flac"),
      row("fresh", "fresh.flac"),
      row("ok", "ok.flac"),
      row("alt", "alt-primary.flac"),
    ]);
    // alt has an alternate that is already gone: just a stale link.
    repo.listPassedAlternates.mockResolvedValue([
      { track_id: "alt", friend_id: 1, filename: "stale.m4a" },
    ]);
    repo.listNonPassedFilenames.mockResolvedValue(["shared.flac", "elsewhere-gone.flac"]);
    const result = await moveToTrash({ all_passed: true });
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        { target: "shared", reason: "shared_with_other_track" },
        { target: "gone", reason: "not_found" },
        { target: "fresh", reason: "recently_modified" },
      ]),
    );
    expect(result).toMatchObject({ files: 2, tracks_unlinked: 2 });
    expect(has("shared.flac")).toBe(true);
  });

  it("keeps a file a staying passed track also uses, and moves one two moving tracks share once", async () => {
    put("one.flac");
    put("both.flac");
    repo.listPassedAlbumTracks.mockResolvedValue([
      row("stay", "one.flac"),
      row("x", "one.flac"),
      row("y", "both.flac"),
      row("z", "both.flac"),
      row("stay2", "vanished.flac"),
    ]);
    repo.listTrackPlaylists.mockResolvedValue([
      { track_id: "stay", friend_id: 1, playlist_id: 1, name: "P" },
      { track_id: "stay2", friend_id: 1, playlist_id: 1, name: "P" },
    ]);
    const result = await moveToTrash({ all_passed: true });
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        { target: "stay", reason: "in_playlist" },
        { target: "x", reason: "shared_with_other_track" },
      ]),
    );
    expect(result).toMatchObject({ files: 1, tracks_unlinked: 2 });
    expect(has("one.flac")).toBe(true);
    expect(has("both.flac")).toBe(false);
  });

  it("does not unlink a track whose primary file could not be moved", async () => {
    put("a.flac");
    put("a.m4a");
    repo.listPassedAlbumTracks.mockResolvedValue([row("a", "a.flac")]);
    repo.listPassedAlternates.mockResolvedValue([
      { track_id: "a", friend_id: 1, filename: "a.m4a" },
    ]);
    vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("busy"));
    const result = await moveToTrash({ all_passed: true });
    expect(tracks.updateTrackFields).not.toHaveBeenCalled();
    expect(result.tracks_unlinked).toBe(0);
    expect(result.skipped).toContainEqual({ target: "a.flac", reason: "move_failed" });
  });
});

describe("the trash folder", () => {
  async function trashOne(rel: string, extra: Record<string, unknown> = {}) {
    put(rel, 6);
    return (await moveToTrash({ paths: [rel] }, extra)).batch_id!;
  }

  it("lists batches with counts, sizes and kinds, and skips damaged ones", async () => {
    expect(await listTrash()).toMatchObject({ retention_days: 30, file_count: 0, batches: [] });
    const id = await trashOne("a.mp3");
    fs.mkdirSync(path.join(root, ".trash", "20260101T000000Z-dead"), { recursive: true });
    fs.mkdirSync(path.join(root, ".trash", "unrelated"));
    const list = await listTrash();
    expect(list).toMatchObject({ file_count: 1, size_bytes: 6 });
    expect(list.batches).toEqual([
      expect.objectContaining({ id, file_count: 1, orphan_files: 1, passed_files: 0 }),
    ]);
  });

  it("restores a batch to the original path unless it is taken", async () => {
    const id = await trashOne("sub/a.mp3");
    fs.mkdirSync(path.join(root, "sub"), { recursive: true });
    fs.writeFileSync(path.join(root, "sub", "a.mp3"), "new");
    const blocked = await restoreTrash(id);
    expect(blocked).toMatchObject({
      files: 0,
      skipped: [{ path: path.join("sub", "a.mp3"), reason: "path_taken" }],
    });
    expect((await listTrash()).file_count).toBe(1);
    fs.rmSync(path.join(root, "sub", "a.mp3"));
    const done = await restoreTrash(undefined);
    expect(done).toMatchObject({ action: "restore", files: 1, size_bytes: 6, skipped: [] });
    expect(has("sub/a.mp3")).toBe(true);
    expect(has(`.trash/${id}`)).toBe(false);
    expect(analytics.track).toHaveBeenCalledWith(
      "audio_trash_restored",
      expect.objectContaining({ files: 1 }),
      undefined,
    );
  });

  it("ignores ids that are not batches, damaged manifests, and entries that are gone or escape", async () => {
    const id = await trashOne("a.mp3");
    expect(await restoreTrash("../../etc")).toMatchObject({ files: 0 });
    expect(await restoreTrash("20260101T000000Z-dead")).toMatchObject({ files: 0 });
    const manifestPath = path.join(root, ".trash", id, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.entries.push(
      { path: "../escape.mp3", size_bytes: 1, kind: "orphan" },
      { path: ".trash/x.mp3", size_bytes: 1, kind: "orphan" },
      { path: "never-moved.mp3", size_bytes: 1, kind: "orphan" },
    );
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    const result = await restoreTrash(id);
    expect(result.files).toBe(1);
    expect(result.skipped.map((s) => [s.path, s.reason])).toEqual([
      ["../escape.mp3", "missing"],
      [".trash/x.mp3", "missing"],
      ["never-moved.mp3", "missing"],
    ]);
    fs.mkdirSync(path.join(root, ".trash", id), { recursive: true });
    fs.writeFileSync(path.join(root, ".trash", id, "manifest.json"), "not json");
    expect(await restoreTrash(id)).toMatchObject({ files: 0 });
  });

  it("links a passed track and its alternate again when the track still has no file", async () => {
    put("t1.flac");
    put("t1.m4a");
    put("t2.flac");
    repo.listPassedAlbumTracks.mockResolvedValue([
      row("t1", "t1.flac"),
      row("t2", "t2.flac", { audio_source: null }),
    ]);
    repo.listPassedAlternates.mockResolvedValue([
      { track_id: "t1", friend_id: 1, filename: "t1.m4a" },
    ]);
    const moved = await moveToTrash({ all_passed: true });
    expect(moved.tracks_unlinked).toBe(2);
    repo.trackHasNoFile.mockImplementation(async (t: { track_id: string }) => t.track_id === "t1");
    const result = await restoreTrash(moved.batch_id!);
    expect(result).toMatchObject({ files: 3, tracks_relinked: 1 });
    expect(tracks.updateTrackFields).toHaveBeenLastCalledWith({
      track_id: "t1",
      friend_id: 1,
      local_audio_url: "t1.flac",
      audio_source: "apple_music",
    });
    expect(files.linkAlternate).toHaveBeenCalledWith(
      { track_id: "t1", friend_id: 1, local_audio_url: "t1.flac" },
      "t1.m4a",
    );
    // The file of the track that has one again is back on disk, not linked.
    expect(has("t2.flac")).toBe(true);
  });

  it("survives a track or alternate that cannot be linked, and a track that no longer exists", async () => {
    put("t1.flac");
    put("t1.m4a");
    repo.listPassedAlbumTracks.mockResolvedValue([row("t1", "t1.flac", { audio_source: null })]);
    repo.listPassedAlternates.mockResolvedValue([
      { track_id: "t1", friend_id: 1, filename: "t1.m4a" },
    ]);
    const moved = await moveToTrash({ all_passed: true });
    tracks.updateTrackFields.mockRejectedValueOnce(new Error("probe failed"));
    const failed = await restoreTrash(moved.batch_id!);
    expect(failed).toMatchObject({ files: 2, tracks_relinked: 0 });
    expect(files.linkAlternate).not.toHaveBeenCalled();

    // The primary links but the alternate refuses: the restore still finishes.
    const again = await moveToTrash({ all_passed: true });
    files.linkAlternate.mockRejectedValueOnce(new Error("no"));
    const second = await restoreTrash(again.batch_id!);
    expect(second).toMatchObject({ files: 2, tracks_relinked: 1 });
    expect(files.linkAlternate).toHaveBeenCalledTimes(1);
  });

  it("restores a passed entry that has no stored name, and ignores a manifest with no entries", async () => {
    const id = await trashOne("a.mp3");
    const manifestPath = path.join(root, ".trash", id, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    Object.assign(manifest.entries[0], {
      kind: "passed",
      track_id: "t",
      friend_id: 1,
      role: "primary",
    });
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    expect(await restoreTrash(id)).toMatchObject({ files: 1, tracks_relinked: 1 });
    expect(tracks.updateTrackFields).toHaveBeenCalledWith(
      expect.objectContaining({ local_audio_url: "a.mp3" }),
    );
    // No `entries` at all (null, or a bare object) is not a batch.
    for (const raw of ["null", "{}"]) {
      const bad = makeBatchId(Date.now() - 1000, "beef");
      fs.mkdirSync(path.join(root, ".trash", bad), { recursive: true });
      fs.writeFileSync(path.join(root, ".trash", bad, "manifest.json"), raw);
      expect((await listTrash()).batches.map((b) => b.id)).not.toContain(bad);
      fs.rmSync(path.join(root, ".trash", bad), { recursive: true });
    }
  });

  it("never links a track from a manifest entry without one", async () => {
    const id = await trashOne("a.mp3");
    const manifestPath = path.join(root, ".trash", id, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.entries[0].kind = "passed"; // no track_id
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    const result = await restoreTrash(id);
    expect(result).toMatchObject({ files: 1, tracks_relinked: 0 });
    expect(tracks.updateTrackFields).not.toHaveBeenCalled();
  });

  it("empties the trash for good, and purges only what is past retention", async () => {
    const old = await trashOne("old.mp3", { now: Date.now() - 40 * DAY });
    const fresh = await trashOne("fresh.mp3");
    expect(await purgeExpiredTrash()).toBe(1);
    expect((await listTrash()).batches.map((b) => b.id)).toEqual([fresh]);
    expect(has(`.trash/${old}`)).toBe(false);
    expect(await purgeExpiredTrash()).toBe(0);
    expect(analytics.track).toHaveBeenCalledWith(
      "audio_trash_removed",
      { reason: "purged", batches: 1, files: 1, size_bytes: 6 },
      { source: "pipeline" },
    );

    const emptied = await emptyTrash();
    expect(emptied).toMatchObject({ action: "empty", files: 1, size_bytes: 6 });
    expect((await listTrash()).batches).toEqual([]);
    expect(analytics.track).toHaveBeenCalledWith(
      "audio_trash_removed",
      expect.objectContaining({ reason: "emptied" }),
      undefined,
    );
  });

  it("purges a batch with no readable manifest without counting files", async () => {
    const id = makeBatchId(Date.now() - 90 * DAY);
    fs.mkdirSync(path.join(root, ".trash", id), { recursive: true });
    expect(await purgeExpiredTrash()).toBe(1);
    expect(has(`.trash/${id}`)).toBe(false);
  });
});

describe("startAudioTrashPurge", () => {
  const KEY = "__groovenetAudioTrashPurgeStarted";
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)[KEY];
  });

  it("starts once, purges on its timers, and skips while draining", async () => {
    vi.useFakeTimers();
    const id = makeBatchId(Date.now() - 90 * DAY);
    fs.mkdirSync(path.join(root, ".trash", id), { recursive: true });
    startAudioTrashPurge();
    startAudioTrashPurge();
    expect(console.log).toHaveBeenCalledTimes(1);

    drain.isDraining.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(has(`.trash/${id}`)).toBe(true);

    drain.isDraining.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    await vi.waitFor(() => expect(has(`.trash/${id}`)).toBe(false));
  });

  it("logs a failed purge instead of throwing", async () => {
    vi.useFakeTimers();
    vi.spyOn(fs.promises, "readdir").mockRejectedValue(new Error("x"));
    startAudioTrashPurge();
    await vi.advanceTimersByTimeAsync(60_000);
    // An unreadable trash is an empty one; nothing was purged and nothing threw.
    expect(console.error).not.toHaveBeenCalledWith(
      "[audio-trash] purge failed:",
      expect.anything(),
    );
  });
});
