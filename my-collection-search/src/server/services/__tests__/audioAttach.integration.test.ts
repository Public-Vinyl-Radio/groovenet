/**
 * The attach service and the source-link tables against a real Postgres (#1675).
 *
 * A mocked `dbQuery` accepts the widened `audio_source` CHECK, the trigger's SQL
 * and the partial unique indexes whether or not Postgres would. The audio is a
 * real FLAC made with ffmpeg and probed with ffprobe; only Redis is replaced, by
 * a recorder that keeps what was queued. Run with `just db-test audioAttach`.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const redis = vi.hoisted(() => ({
  lists: new Map<string, string[]>(),
  hashes: new Map<string, Record<string, string>>(),
}));
vi.mock("@/lib/redis", () => {
  const api = {
    lpush: async (key: string, value: string) => {
      redis.lists.set(key, [value, ...(redis.lists.get(key) ?? [])]);
      return 1;
    },
    hset: (key: string, value: Record<string, string>) => {
      redis.hashes.set(key, { ...(redis.hashes.get(key) ?? {}), ...value });
      return api;
    },
    hgetall: async (key: string) => redis.hashes.get(key) ?? {},
    multi: () => api,
    pipeline: () => api,
    del: () => api,
    zadd: () => api,
    expire: () => api,
    exec: async () => [],
  };
  return { getRedisConnection: () => api };
});
vi.mock("@/server/services/embeddingQueueService", () => ({
  embeddingQueueService: { enqueue: vi.fn().mockResolvedValue(undefined) },
}));

import { dbPool, dbQuery } from "@/lib/serverDb";
import {
  BACKFILL_SQL,
  down as sourceLinksDown,
  up as sourceLinksUp,
} from "../../../../migrations/1798070000000_source-link-tables.js";
import { trackLinkRepository } from "@/server/repositories/trackLinkRepository";
import { audioAttachService } from "../audioAttachService";

const dbTest = it.skipIf(process.env.RUN_DB_TESTS !== "1");
const USERNAME = "audio-attach-friend";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "audio-attach-"));
const library = path.join(root, "audio");
const incoming = path.join(root, "incoming");
let friendId = 0;

function makeAudio(name: string, codecArgs: string[]): string {
  const out = path.join(incoming, name);
  execFileSync(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=duration=1", ...codecArgs, out],
    { stdio: "ignore" },
  );
  return out;
}

async function insertTrack(trackId: string, extra: Record<string, string | null> = {}) {
  const columns = ["track_id", "username", "friend_id", "title", "artist", ...Object.keys(extra)];
  const values = [trackId, USERNAME, friendId, "t", "a", ...Object.values(extra)];
  await dbQuery(
    `INSERT INTO tracks (${columns.join(", ")})
     VALUES (${values.map((_, i) => `$${i + 1}`).join(", ")})`,
    values,
  );
}

const row = async (trackId: string) =>
  (
    await dbQuery(`SELECT * FROM tracks WHERE track_id = $1 AND friend_id = $2`, [
      trackId,
      friendId,
    ])
  ).rows[0];
const links = async (trackId: string) =>
  (
    await dbQuery(
      `SELECT kind, url, is_primary, origin FROM track_links
        WHERE track_id = $1 AND friend_id = $2 ORDER BY kind, is_primary DESC, url`,
      [trackId, friendId],
    )
  ).rows;
const queued = (key: string) => (redis.lists.get(key) ?? []).map((v) => JSON.parse(v));

async function cleanup() {
  await dbQuery(
    `DELETE FROM albums WHERE friend_id IN (SELECT id FROM friends WHERE username = $1)`,
    [USERNAME],
  );
  await dbQuery(`DELETE FROM tracks WHERE username = $1`, [USERNAME]);
  await dbQuery(`DELETE FROM friends WHERE username = $1`, [USERNAME]);
}

beforeAll(async () => {
  if (process.env.RUN_DB_TESTS !== "1") return;
  fs.mkdirSync(library, { recursive: true });
  fs.mkdirSync(incoming, { recursive: true });
  process.env.AUDIO_DIR = library;
  await cleanup();
  friendId = (
    await dbQuery<{ id: number }>(`INSERT INTO friends (username) VALUES ($1) RETURNING id`, [
      USERNAME,
    ])
  ).rows[0].id;
});

afterAll(async () => {
  if (process.env.RUN_DB_TESTS === "1") await cleanup();
  fs.rmSync(root, { recursive: true, force: true });
  await dbPool.end();
});

beforeEach(() => {
  redis.lists.clear();
  redis.hashes.clear();
  // The fingerprint engine fingerprint-service advertises, so the trigger can queue.
  redis.hashes.set("fingerprint:engine", {
    fingerprint_type: "chromaprint",
    fingerprint_version: "1",
  });
});

describe("audioAttachService (real Postgres, real FLAC)", () => {
  dbTest("attaches a FLAC: the row, the fingerprint job and the analysis job", async () => {
    await insertTrack("flac1");
    const file = makeAudio("a.flac", ["-c:a", "flac"]);

    const result = await audioAttachService.attach({
      friend_id: friendId,
      track_id: "flac1",
      file,
      source: "youtube",
      policy: "fill",
    });

    expect(result).toMatchObject({ status: "attached", local_audio_url: "flac1.flac" });
    expect(fs.existsSync(path.join(library, "flac1.flac"))).toBe(true);
    expect(await row("flac1")).toMatchObject({
      local_audio_url: "flac1.flac",
      audio_source: "youtube",
      audio_codec: "flac",
      audio_lossless: true,
      audio_provider: null,
    });
    expect(queued("fingerprint_index_queue")).toEqual([
      expect.objectContaining({ track_id: "flac1", friend_id: friendId, file_path: "flac1.flac" }),
    ]);
    const jobs = queued("download_queue");
    expect(jobs.map((j) => j.job_type).sort()).toEqual(["analyze-local", "extract-cover-art"]);
    expect(jobs.every((j) => j.local_audio_url === "flac1.flac")).toBe(true);
  });

  dbTest("a failed probe leaves the track, the library and the queues untouched", async () => {
    await insertTrack("bad1");
    const file = path.join(incoming, "garbage.bin");
    fs.writeFileSync(file, "this is not audio");
    const before = await row("bad1");
    const filesBefore = fs.readdirSync(library).sort();

    const result = await audioAttachService.attach({
      friend_id: friendId,
      track_id: "bad1",
      file,
      source: "upload",
      policy: "replace",
    });

    expect(result).toMatchObject({ status: "rejected", code: "not_readable" });
    expect(await row("bad1")).toEqual(before);
    expect(fs.readdirSync(library).sort()).toEqual(filesBefore);
    expect(redis.lists.size).toBe(0);
  });

  dbTest("keep_both_prefer_new links the old file as an alternate", async () => {
    await insertTrack("both1");
    const first = makeAudio("b1.mp3", ["-c:a", "libmp3lame"]);
    await audioAttachService.attach({
      friend_id: friendId,
      track_id: "both1",
      file: first,
      source: "youtube",
      policy: "fill",
    });

    const second = makeAudio("b2.flac", ["-c:a", "flac"]);
    const result = await audioAttachService.attach({
      friend_id: friendId,
      track_id: "both1",
      file: second,
      source: "upload",
      policy: "keep_both_prefer_new",
    });

    expect(result).toMatchObject({
      local_audio_url: "both1.flac",
      alternate_audio_url: "both1.mp3",
    });
    expect(await row("both1")).toMatchObject({
      local_audio_url: "both1.flac",
      audio_source: "upload",
    });
    const alternates = await dbQuery(
      `SELECT filename FROM track_audio_files WHERE track_id = 'both1' AND friend_id = $1`,
      [friendId],
    );
    expect(alternates.rows).toEqual([{ filename: "both1.mp3" }]);
  });

  dbTest("replace deletes the old file once the row has the new one", async () => {
    await insertTrack("rep1");
    await audioAttachService.attach({
      friend_id: friendId,
      track_id: "rep1",
      file: makeAudio("r1.mp3", ["-c:a", "libmp3lame"]),
      source: "youtube",
      policy: "fill",
    });
    expect(fs.existsSync(path.join(library, "rep1.mp3"))).toBe(true);

    const result = await audioAttachService.attach({
      friend_id: friendId,
      track_id: "rep1",
      file: makeAudio("r2.flac", ["-c:a", "flac"]),
      source: "apple_music",
      policy: "replace",
    });

    expect(result).toMatchObject({ local_audio_url: "rep1.flac", removed: "rep1.mp3" });
    expect(fs.existsSync(path.join(library, "rep1.mp3"))).toBe(false);
    expect((await row("rep1")).local_audio_url).toBe("rep1.flac");
  });
});

describe("audio_source and provider columns (real Postgres)", () => {
  dbTest("the CHECK accepts the new values and still refuses anything else", async () => {
    await insertTrack("chk1");
    for (const value of ["vinyl_master", "import", "provider", "upload"]) {
      await dbQuery(`UPDATE tracks SET audio_source = $1 WHERE track_id = 'chk1'`, [value]);
    }
    await expect(
      dbQuery(`UPDATE tracks SET audio_source = 'bogus' WHERE track_id = 'chk1'`),
    ).rejects.toThrow(/tracks_audio_source_check/);
    await dbQuery(
      `UPDATE tracks SET audio_provider = 'p', audio_provenance = $1 WHERE track_id = 'chk1'`,
      [JSON.stringify({ recording_id: 3 })],
    );
    expect(await row("chk1")).toMatchObject({
      audio_provider: "p",
      audio_provenance: { recording_id: 3 },
    });
  });
});

describe("track_links and album_links (real Postgres)", () => {
  dbTest("the backfill copies the three columns as primary 'column' links", async () => {
    await insertTrack("bf1", {
      apple_music_url: "https://music.apple.com/us/song/1",
      youtube_url: "https://youtu.be/abc",
      soundcloud_url: "   ",
    });
    await insertTrack("bf2", { soundcloud_url: "https://soundcloud.com/a/b" });
    await insertTrack("bf3");
    const expected = {
      bf1: await links("bf1"),
      bf2: await links("bf2"),
      bf3: await links("bf3"),
    };

    // Replay the backfill over the same rows from an empty table.
    await dbQuery(`DELETE FROM track_links WHERE friend_id = $1`, [friendId]);
    await dbQuery(BACKFILL_SQL);
    await dbQuery(BACKFILL_SQL); // idempotent

    expect({ bf1: await links("bf1"), bf2: await links("bf2"), bf3: await links("bf3") }).toEqual(
      expected,
    );
    expect(await links("bf1")).toEqual([
      {
        kind: "apple_music",
        url: "https://music.apple.com/us/song/1",
        is_primary: true,
        origin: "column",
      },
      { kind: "youtube", url: "https://youtu.be/abc", is_primary: true, origin: "column" },
    ]);
    expect(await links("bf3")).toEqual([]);
  });

  dbTest("the trigger mirrors column writes: set, change, clear", async () => {
    await insertTrack("trg1", { youtube_url: "https://youtu.be/one" });
    expect(await links("trg1")).toEqual([
      { kind: "youtube", url: "https://youtu.be/one", is_primary: true, origin: "column" },
    ]);

    await dbQuery(`UPDATE tracks SET youtube_url = $1 WHERE track_id = 'trg1'`, [
      "https://youtu.be/two",
    ]);
    expect(await links("trg1")).toEqual([
      { kind: "youtube", url: "https://youtu.be/two", is_primary: true, origin: "column" },
    ]);

    await dbQuery(`UPDATE tracks SET apple_music_url = $1 WHERE track_id = 'trg1'`, [
      " https://music.apple.com/us/song/9 ",
    ]);
    expect((await links("trg1")).map((l) => l.kind)).toEqual(["apple_music", "youtube"]);

    await dbQuery(
      `UPDATE tracks SET youtube_url = NULL, apple_music_url = '' WHERE track_id = 'trg1'`,
    );
    expect(await links("trg1")).toEqual([]);

    // A write to an unrelated column touches no link.
    await dbQuery(
      `UPDATE tracks SET youtube_url = 'https://youtu.be/three' WHERE track_id = 'trg1'`,
    );
    const before = await dbQuery(`SELECT id FROM track_links WHERE track_id = 'trg1'`);
    await dbQuery(`UPDATE tracks SET notes = 'hello' WHERE track_id = 'trg1'`);
    expect((await dbQuery(`SELECT id FROM track_links WHERE track_id = 'trg1'`)).rows).toEqual(
      before.rows,
    );
  });

  dbTest("a column write never overwrites a link another writer made", async () => {
    await insertTrack("trg2");
    await dbQuery(
      `INSERT INTO track_links (track_id, friend_id, kind, url, is_primary, origin)
       VALUES ('trg2', $1, 'youtube', 'https://youtu.be/manual', true, 'manual')`,
      [friendId],
    );

    await dbQuery(
      `UPDATE tracks SET youtube_url = 'https://youtu.be/legacy' WHERE track_id = 'trg2'`,
    );
    expect(await links("trg2")).toEqual([
      { kind: "youtube", url: "https://youtu.be/manual", is_primary: true, origin: "manual" },
      { kind: "youtube", url: "https://youtu.be/legacy", is_primary: false, origin: "column" },
    ]);

    await dbQuery(`UPDATE tracks SET youtube_url = NULL WHERE track_id = 'trg2'`);
    expect(await links("trg2")).toEqual([
      { kind: "youtube", url: "https://youtu.be/manual", is_primary: true, origin: "manual" },
    ]);
  });

  dbTest("one primary per kind, any number of alternates, gone with the track", async () => {
    await insertTrack("uq1");
    const add = (url: string, primary: boolean) =>
      dbQuery(
        `INSERT INTO track_links (track_id, friend_id, kind, url, is_primary, origin)
         VALUES ('uq1', $1, 'bandcamp', $2, $3, 'manual')`,
        [friendId, url, primary],
      );
    await add("https://a.bandcamp.com/1", true);
    await add("https://a.bandcamp.com/2", false);
    await add("https://a.bandcamp.com/3", false);
    await expect(add("https://a.bandcamp.com/4", true)).rejects.toThrow(
      /track_links_one_primary_per_kind/,
    );
    await expect(add("https://a.bandcamp.com/2", false)).rejects.toThrow(/duplicate key/);

    await dbQuery(`DELETE FROM tracks WHERE track_id = 'uq1'`);
    expect(await links("uq1")).toEqual([]);
  });

  dbTest("album_links follow the same rules and cascade with the album", async () => {
    await dbQuery(
      `INSERT INTO albums (release_id, friend_id, title, artist) VALUES ('rel-links', $1, 'T', 'A')`,
      [friendId],
    );
    const add = (url: string, primary: boolean) =>
      dbQuery(
        `INSERT INTO album_links (release_id, friend_id, kind, url, is_primary, origin)
         VALUES ('rel-links', $1, 'bandcamp', $2, $3, 'manual')`,
        [friendId, url, primary],
      );
    await add("https://a.bandcamp.com/album", true);
    await add("https://b.bandcamp.com/album", false);
    await expect(add("https://c.bandcamp.com/album", true)).rejects.toThrow(
      /album_links_one_primary_per_kind/,
    );
    await dbQuery(`DELETE FROM albums WHERE release_id = 'rel-links' AND friend_id = $1`, [
      friendId,
    ]);
    const rest = await dbQuery(`SELECT 1 FROM album_links WHERE release_id = 'rel-links'`);
    expect(rest.rows).toEqual([]);
  });

  dbTest("source_links read back through the repository", async () => {
    await insertTrack("rd1", {
      apple_music_url: "https://music.apple.com/us/song/5",
      youtube_url: "https://youtu.be/q",
    });
    expect(await trackLinkRepository.listForTrack("rd1", friendId)).toEqual([
      {
        kind: "apple_music",
        url: "https://music.apple.com/us/song/5",
        primary: true,
        origin: "column",
      },
      { kind: "youtube", url: "https://youtu.be/q", primary: true, origin: "column" },
    ]);
  });

  dbTest("the migration rolls back and applies again", async () => {
    await insertTrack("mig1", { youtube_url: "https://youtu.be/mig" });
    const run = async (fn: typeof sourceLinksUp) => {
      const statements: string[] = [];
      fn({ sql: (text: string) => statements.push(text) } as unknown as Parameters<typeof fn>[0]);
      for (const text of statements) await dbQuery(text);
    };

    await run(sourceLinksDown);
    await expect(dbQuery(`SELECT 1 FROM track_links`)).rejects.toThrow(/does not exist/);
    await dbQuery(`UPDATE tracks SET youtube_url = youtube_url WHERE track_id = 'mig1'`);

    await run(sourceLinksUp);
    expect(await links("mig1")).toEqual([
      { kind: "youtube", url: "https://youtu.be/mig", is_primary: true, origin: "column" },
    ]);
  });
});
