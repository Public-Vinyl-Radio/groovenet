/**
 * Passed albums' audio and the trash, against a real Postgres and real files
 * (#1719): a cleanup moves the files and unlinks the tracks, a restore puts
 * them back and links them again, an album that stopped being passed between
 * the scan and the action is skipped, and the purge removes only old batches.
 * Run with `just db-test audioTrash`.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import {
  emptyTrash,
  listTrash,
  moveToTrash,
  purgeExpiredTrash,
  restoreTrash,
} from "../audioTrashService";
import { scanOrphans, scanPassedAlbums } from "../storageOrphanService";

const dbTest = it.skipIf(process.env.RUN_DB_TESTS !== "1");
const USERNAME = "audio-trash-1719";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audio-trash-"));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), "audio-trash-outside-"));
const LONG_AGO = new Date("2026-01-01T00:00:00Z");
let friendId = 0;

function makeAudio(name: string, root = dir) {
  const full = path.join(root, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=duration=1", full], {
    stdio: "ignore",
  });
  fs.utimesSync(full, LONG_AGO, LONG_AGO);
}

async function album(releaseId: string, ownership: "owned" | "wanted" | "passed") {
  await dbQuery(
    `INSERT INTO albums (release_id, friend_id, title, artist, ownership, passed_at)
     VALUES ($1, $2, $3, 'Artist', $4::varchar, CASE WHEN $4::text = 'passed' THEN now() END)`,
    [releaseId, friendId, `Album ${releaseId}`, ownership],
  );
}

async function track(trackId: string, releaseId: string, file: string | null) {
  await dbQuery(
    `INSERT INTO tracks (track_id, username, friend_id, release_id, title, artist, local_audio_url, audio_codec)
     VALUES ($1, $2, $3, $4, 't', 'a', $5::text, CASE WHEN $5::text IS NULL THEN NULL ELSE 'flac' END)`,
    [trackId, USERNAME, friendId, releaseId, file],
  );
}

const trackRow = async (id: string) =>
  (
    await dbQuery<{ local_audio_url: string | null; audio_codec: string | null }>(
      `SELECT local_audio_url, audio_codec FROM tracks WHERE track_id = $1 AND friend_id = $2`,
      [id, friendId],
    )
  ).rows[0];

const onDisk = (rel: string) => fs.existsSync(path.join(dir, rel));

async function cleanup() {
  await dbQuery(
    `DELETE FROM playlist_tracks WHERE playlist_id IN (SELECT id FROM playlists WHERE name = $1)`,
    [USERNAME],
  );
  await dbQuery(`DELETE FROM playlists WHERE name = $1`, [USERNAME]);
  await dbQuery(`DELETE FROM tracks WHERE username = $1`, [USERNAME]);
  await dbQuery(
    `DELETE FROM albums WHERE friend_id IN (SELECT id FROM friends WHERE username = $1)`,
    [USERNAME],
  );
  await dbQuery(`DELETE FROM friends WHERE username = $1`, [USERNAME]);
}

async function seed() {
  await cleanup();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  friendId = (
    await dbQuery<{ id: number }>(`INSERT INTO friends (username) VALUES ($1) RETURNING id`, [
      USERNAME,
    ])
  ).rows[0].id;
  for (const f of ["p1a.flac", "p1a.m4a", "p1b.flac", "p2.flac", "w1.flac", "o1.flac", "stray.m4a"])
    makeAudio(f);
  makeAudio("escape.flac", outside);
  await album("P1", "passed");
  await album("P2", "passed");
  await album("W1", "wanted");
  await album("O1", "owned");
  await track("p1a", "P1", "p1a.flac");
  await track("p1b", "P1", "p1b.flac");
  await track("p2", "P2", "p2.flac");
  await track("w1", "W1", "w1.flac");
  await track("o1", "O1", "o1.flac");
  await dbQuery(
    `INSERT INTO track_audio_files (track_id, friend_id, filename, container, codec) VALUES ('p1a', $1, 'p1a.m4a', 'mov', 'aac')`,
    [friendId],
  );
  const playlist = await dbQuery<{ id: number }>(
    `INSERT INTO playlists (name) VALUES ($1) RETURNING id`,
    [USERNAME],
  );
  await dbQuery(
    `INSERT INTO playlist_tracks (playlist_id, track_id, friend_id, position) VALUES ($1, 'p2', $2, 0)`,
    [playlist.rows[0].id, friendId],
  );
}

beforeAll(async () => {
  if (process.env.RUN_DB_TESTS !== "1") return;
  process.env.AUDIO_DIR = dir;
  process.env.AUDIO_INGEST_DIR = path.join(dir, "ingest");
  await seed();
});

afterAll(async () => {
  if (process.env.RUN_DB_TESTS === "1") await cleanup();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
  await dbPool.end();
});

describe("passed albums' audio and the trash (real Postgres)", () => {
  dbTest("lists only passed albums, with their alternates and a playlist flag", async () => {
    const albums = await scanPassedAlbums();
    expect(albums.map((a) => [a.release_id, a.track_count, a.file_count])).toEqual(
      expect.arrayContaining([
        ["P1", 2, 3],
        ["P2", 1, 1],
      ]),
    );
    expect(albums).toHaveLength(2);
    expect(albums.find((a) => a.release_id === "P2")).toMatchObject({
      playlist_track_count: 1,
      playlists: [USERNAME],
    });
    expect(albums.find((a) => a.release_id === "P1")!.size_bytes).toBeGreaterThan(0);
    // Nothing of a passed album is an orphan, and the unreferenced file is.
    expect((await scanOrphans()).files.map((f) => f.path)).toEqual(["stray.m4a"]);
  });

  dbTest("moves a passed album to the trash, unlinks its tracks, and restores it", async () => {
    const dry = await moveToTrash({ all_passed: true, dry_run: true });
    expect(dry).toMatchObject({ dry_run: true, files: 3, albums: 1, tracks_unlinked: 2 });
    expect(dry.skipped).toEqual([{ target: "p2", reason: "in_playlist" }]);
    expect(onDisk("p1a.flac")).toBe(true);

    const moved = await moveToTrash({ all_passed: true });
    expect(moved).toMatchObject({ files: 3, albums: 1, tracks_unlinked: 2 });
    expect(onDisk("p1a.flac")).toBe(false);
    expect(onDisk("p1b.flac")).toBe(false);
    expect(onDisk("p2.flac")).toBe(true); // in a playlist: not in "all"
    expect(await trackRow("p1a")).toEqual({ local_audio_url: null, audio_codec: null });
    expect((await trackRow("p2")).local_audio_url).toBe("p2.flac");
    expect((await dbQuery(`SELECT 1 FROM track_audio_files WHERE track_id = 'p1a'`)).rowCount).toBe(
      0,
    );
    expect(await listTrash()).toMatchObject({ file_count: 3, batches: [{ id: moved.batch_id }] });
    // The trash is not scanned.
    expect((await scanOrphans()).files.map((f) => f.path)).toEqual(["stray.m4a"]);

    const restored = await restoreTrash(undefined);
    expect(restored).toMatchObject({ files: 3, tracks_relinked: 2, skipped: [] });
    expect(onDisk("p1a.flac") && onDisk("p1a.m4a") && onDisk("p1b.flac")).toBe(true);
    expect((await trackRow("p1a")).local_audio_url).toBe("p1a.flac");
    expect((await trackRow("p1a")).audio_codec).not.toBeNull();
    expect(
      (await dbQuery(`SELECT filename FROM track_audio_files WHERE track_id = 'p1a'`)).rows,
    ).toEqual([{ filename: "p1a.m4a" }]);
    expect((await listTrash()).file_count).toBe(0);
  });

  dbTest(
    "skips an album that became wanted, or a file another track uses, since the scan",
    async () => {
      await scanPassedAlbums();
      await dbQuery(
        `UPDATE albums SET ownership = 'wanted' WHERE friend_id = $1 AND release_id = 'P1'`,
        [friendId],
      );
      const wanted = await moveToTrash({
        release_ids: [{ release_id: "P1", friend_id: friendId }],
      });
      expect(wanted).toMatchObject({ files: 0, batch_id: null });
      expect(wanted.skipped).toEqual([{ target: `P1:${friendId}`, reason: "not_passed" }]);
      expect(onDisk("p1a.flac")).toBe(true);
      await dbQuery(
        `UPDATE albums SET ownership = 'passed' WHERE friend_id = $1 AND release_id = 'P1'`,
        [friendId],
      );

      // An owned pressing that points at the same file keeps it in use.
      await track("o2", "O1", "p1b.flac");
      const shared = await moveToTrash({
        release_ids: [{ release_id: "P1", friend_id: friendId }],
      });
      expect(shared.skipped).toContainEqual({ target: "p1b", reason: "shared_with_other_track" });
      expect(onDisk("p1b.flac")).toBe(true);
      expect((await trackRow("p1b")).local_audio_url).toBe("p1b.flac");
      await dbQuery(`DELETE FROM tracks WHERE track_id = 'o2'`);
      await restoreTrash(undefined);
    },
  );

  dbTest("moves a playlist track only when it is named, and restores it too", async () => {
    const ref = [{ release_id: "P2", friend_id: friendId }];
    expect(await moveToTrash({ release_ids: ref })).toMatchObject({ files: 0 });
    const named = await moveToTrash({ release_ids: ref, include_playlist_tracks: true });
    expect(named).toMatchObject({ files: 1, tracks_unlinked: 1 });
    expect(onDisk("p2.flac")).toBe(false);
    expect(await restoreTrash(named.batch_id!)).toMatchObject({ files: 1, tracks_relinked: 1 });
    expect((await trackRow("p2")).local_audio_url).toBe("p2.flac");
  });

  dbTest(
    "moves orphans, refusing a file that gained a track or lies outside the volume",
    async () => {
      fs.symlinkSync(path.join(outside, "escape.flac"), path.join(dir, "link.flac"));
      const result = await moveToTrash({
        paths: ["stray.m4a", "o1.flac", "../escape.flac", "link.flac", "nope.mp3"],
      });
      expect(result).toMatchObject({ files: 1, albums: 0, tracks_unlinked: 0 });
      expect(result.skipped).toEqual(
        expect.arrayContaining([
          { target: "o1.flac", reason: "now_referenced" },
          { target: "../escape.flac", reason: "outside_audio_dir" },
          { target: "link.flac", reason: "outside_audio_dir" },
          { target: "nope.mp3", reason: "not_found" },
        ]),
      );
      expect(onDisk("stray.m4a")).toBe(false);
      expect(fs.existsSync(path.join(outside, "escape.flac"))).toBe(true);

      // Restoring puts it back unless the path is taken since.
      fs.writeFileSync(path.join(dir, "stray.m4a"), "x");
      const taken = await restoreTrash(result.batch_id!);
      expect(taken).toMatchObject({
        files: 0,
        skipped: [{ path: "stray.m4a", reason: "path_taken" }],
      });
      fs.rmSync(path.join(dir, "stray.m4a"));
      expect(await restoreTrash(result.batch_id!)).toMatchObject({ files: 1 });
      expect(onDisk("stray.m4a")).toBe(true);
    },
  );

  dbTest("purges only batches older than the retention, and empties the rest", async () => {
    process.env.AUDIO_TRASH_RETENTION_DAYS = "30";
    const old = await moveToTrash({ paths: ["stray.m4a"] }, { now: Date.now() - 40 * 86_400_000 });
    makeAudio("recent-orphan.m4a");
    const fresh = await moveToTrash({ paths: ["recent-orphan.m4a"] });
    expect((await listTrash()).batches.map((b) => b.id).sort()).toEqual(
      [old.batch_id, fresh.batch_id].sort(),
    );

    expect(await purgeExpiredTrash()).toBe(1);
    expect((await listTrash()).batches.map((b) => b.id)).toEqual([fresh.batch_id]);

    expect(await emptyTrash()).toMatchObject({ action: "empty", files: 1 });
    expect((await listTrash()).file_count).toBe(0);
    delete process.env.AUDIO_TRASH_RETENTION_DAYS;
  });
});
