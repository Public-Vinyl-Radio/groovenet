import { beforeEach, describe, expect, it, vi } from "vitest";
import { storageOrphanRepository } from "../storageOrphanRepository";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

beforeEach(() => vi.resetAllMocks());

describe("storageOrphanRepository", () => {
  it("lists tracks that name an audio file", async () => {
    dbQuery.mockResolvedValue({ rows: [{ track_id: "t1" }] });
    expect(await storageOrphanRepository.listTracksWithAudio()).toEqual([{ track_id: "t1" }]);
    expect(dbQuery.mock.calls[0][0]).toContain("local_audio_url IS NOT NULL");
  });

  it("lists linked alternate filenames", async () => {
    dbQuery.mockResolvedValue({ rows: [{ filename: "a.m4a" }] });
    expect(await storageOrphanRepository.listAlternateFilenames()).toEqual(["a.m4a"]);
    expect(dbQuery.mock.calls[0][0]).toContain("track_audio_files");
  });

  it("upserts the single result row as JSON", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    const scannedAt = new Date("2026-11-06T00:00:00Z");
    await storageOrphanRepository.saveResult({
      scannedAt,
      durationMs: 12,
      files: [{ path: "a.mp3", size_bytes: 1, modified_at: "x" }],
      tracks: [],
      passedAlbums: [],
    });
    const [sql, values] = dbQuery.mock.calls[0];
    expect(sql).toContain("ON CONFLICT (id) DO UPDATE");
    expect(values).toEqual([
      scannedAt,
      12,
      JSON.stringify([{ path: "a.mp3", size_bytes: 1, modified_at: "x" }]),
      "[]",
      "[]",
    ]);
  });

  it("records an error without touching the previous result", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    await storageOrphanRepository.saveError("disk gone");
    const [sql, values] = dbQuery.mock.calls[0];
    expect(sql).toContain("SET error = EXCLUDED.error");
    expect(sql).not.toContain("files");
    expect(values).toEqual(["disk gone"]);
  });

  it("pages both lists, and returns null before any scan", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ files_total: 3, passed_files: "4", passed_bytes: "2048" }],
    });
    expect(await storageOrphanRepository.getPage(5, 10, 20, 30)).toEqual({
      files_total: 3,
      passed_files: 4,
      passed_bytes: 2048,
    });
    expect(dbQuery.mock.calls[0][1]).toEqual([5, 10, 20, 30]);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await storageOrphanRepository.getPage(5, 0, 0)).toBeNull();
  });

  it("sums orphan bytes, treating no row as zero", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ bytes: "4096" }] });
    expect(await storageOrphanRepository.getFileBytes()).toBe(4096);
    dbQuery.mockResolvedValueOnce({ rows: [{ bytes: null }] });
    expect(await storageOrphanRepository.getFileBytes()).toBe(0);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await storageOrphanRepository.getFileBytes()).toBe(0);
  });

  it("lists passed albums' tracks, narrowed to the albums asked for", async () => {
    dbQuery.mockResolvedValue({ rows: [{ track_id: "t" }] });
    expect(await storageOrphanRepository.listPassedAlbumTracks()).toEqual([{ track_id: "t" }]);
    expect(dbQuery.mock.calls[0][0]).toContain("a.ownership = 'passed'");
    expect(dbQuery.mock.calls[0][1]).toEqual([null]);
    await storageOrphanRepository.listPassedAlbumTracks([{ release_id: "R", friend_id: 2 }]);
    expect(dbQuery.mock.calls[1][1]).toEqual([JSON.stringify([{ release_id: "R", friend_id: 2 }])]);
  });

  it("lists passed albums' alternates and the file names others still use", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ track_id: "t", friend_id: 1, filename: "a.m4a" }] });
    expect(await storageOrphanRepository.listPassedAlternates()).toHaveLength(1);
    dbQuery.mockResolvedValueOnce({ rows: [{ filename: "x.mp3" }, { filename: "y.mp3" }] });
    expect(await storageOrphanRepository.listNonPassedFilenames()).toEqual(["x.mp3", "y.mp3"]);
    expect(dbQuery.mock.calls[1][0]).toContain("track_audio_files");
  });

  it("looks up playlists only when there are tracks to look up", async () => {
    expect(await storageOrphanRepository.listTrackPlaylists([])).toEqual([]);
    expect(dbQuery).not.toHaveBeenCalled();
    dbQuery.mockResolvedValue({ rows: [{ track_id: "t", name: "Friday" }] });
    expect(
      await storageOrphanRepository.listTrackPlaylists([{ track_id: "t", friend_id: 1 }]),
    ).toEqual([{ track_id: "t", name: "Friday" }]);
    expect(dbQuery.mock.calls[0][1]).toEqual([JSON.stringify([{ track_id: "t", friend_id: 1 }])]);
  });

  it("removes a track's alternates and reports whether it has no file", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });
    await storageOrphanRepository.removeAlternates({ track_id: "t", friend_id: 1 });
    expect(dbQuery.mock.calls[0][1]).toEqual(["t", 1]);
    dbQuery.mockResolvedValueOnce({ rows: [{ empty: true }] });
    expect(await storageOrphanRepository.trackHasNoFile({ track_id: "t", friend_id: 1 })).toBe(
      true,
    );
    dbQuery.mockResolvedValueOnce({ rows: [{ empty: false }] });
    expect(await storageOrphanRepository.trackHasNoFile({ track_id: "t", friend_id: 1 })).toBe(
      false,
    );
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await storageOrphanRepository.trackHasNoFile({ track_id: "t", friend_id: 1 })).toBe(
      false,
    );
  });
});
