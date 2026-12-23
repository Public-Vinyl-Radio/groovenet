/**
 * "Your copy" against a real Postgres (#1332): the playlists a record is in as
 * each profile sees them (a private playlist of someone else's is neither
 * listed nor counted), play counts that don't double when a track is on a
 * playlist twice, the spin summary and the care summary (voided and deleted
 * copies left out). Run with `just db-test albumYourCopy`; CI runs it too.
 */
import type { QueryResultRow } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { playlistRepository } from "../playlistRepository";
import { spinSessionRepository } from "../spinSessionRepository";
import { recordActionRepository } from "../recordActionRepository";
import { getAlbumYourCopy } from "@/server/services/albumYourCopyService";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

const RELEASE = "your-copy-1332";
const OTHER_RELEASE = "your-copy-1332-other";
let friend = 0;
let owner = "";
let guest = "";
const playlistIds: number[] = [];

async function one<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await dbQuery<T>(sql, params);
  return rows[0];
}

beforeAll(async () => {
  if (!enabled) return;
  friend = (
    await one<{ id: number }>(
      "INSERT INTO friends (username) VALUES ('your-copy-1332') ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username RETURNING id",
    )
  ).id;
  owner = (
    await one<{ id: string }>(
      "INSERT INTO users (name, is_owner) VALUES ('yc-owner', false) RETURNING id",
    )
  ).id;
  guest = (
    await one<{ id: string }>(
      "INSERT INTO users (name, is_owner) VALUES ('yc-guest', false) RETURNING id",
    )
  ).id;

  for (const [release, title] of [
    [RELEASE, "Mine"],
    [OTHER_RELEASE, "Other"],
  ]) {
    await dbQuery(
      "INSERT INTO albums (release_id, friend_id, title, artist, date_added, purchase_price, condition) VALUES ($1,$2,$3,'A', '2026-03-01', 19, 'Mint')",
      [release, friend, title],
    );
  }
  for (const [id, release] of [
    ["yc-t1", RELEASE],
    ["yc-t2", RELEASE],
    ["yc-t3", OTHER_RELEASE],
  ]) {
    await dbQuery(
      "INSERT INTO tracks (track_id, username, friend_id, title, artist, release_id) VALUES ($1, 'yc', $2, $1, 'A', $3)",
      [id, friend, release],
    );
  }

  const playlist = async (name: string, ownerId: string, visibility: string, tracks: string[]) => {
    const { id } = await one<{ id: number }>(
      "INSERT INTO playlists (name, owner_id, visibility) VALUES ($1,$2,$3) RETURNING id",
      [name, ownerId, visibility],
    );
    playlistIds.push(id);
    for (const [i, track] of tracks.entries()) {
      await dbQuery(
        "INSERT INTO playlist_tracks (playlist_id, track_id, friend_id, position) VALUES ($1,$2,$3,$4)",
        [id, track, friend, i],
      );
    }
  };
  await playlist("yc household", owner, "household", ["yc-t1", "yc-t2", "yc-t1", "yc-t3"]);
  await playlist("yc owner private", owner, "private", ["yc-t1"]);
  await playlist("yc guest private", guest, "private", ["yc-t2"]);
  await playlist("yc elsewhere", owner, "household", ["yc-t3"]);

  // Three spins of the record, one of another; track events for t1 (twice) and t2.
  for (const [release, at] of [
    [RELEASE, "2026-04-01T10:00:00Z"],
    [RELEASE, "2026-05-01T10:00:00Z"],
    [RELEASE, "2026-06-01T10:00:00Z"],
    [OTHER_RELEASE, "2026-07-01T10:00:00Z"],
  ]) {
    const { id } = await one<{ id: number }>(
      `INSERT INTO spin_sessions (friend_id, release_id, medium, selection_mode, played_at)
       VALUES ($1,$2,'vinyl','sides',$3) RETURNING id`,
      [friend, release, at],
    );
    if (release === RELEASE) {
      for (const [n, track] of ["yc-t1", "yc-t2"].entries()) {
        if (at.startsWith("2026-06") && track === "yc-t2") continue;
        await dbQuery(
          `INSERT INTO track_spin_events (session_id, friend_id, release_id, track_id, played_at, ordinal, title_snapshot, artist_snapshot, album_snapshot)
           VALUES ($1,$2,$3,$4,$5,$6,'t','a','al')`,
          [id, friend, release, track, at, n],
        );
      }
    }
  }

  // Two copies; one cleaned twice (one voided), one deleted copy with an action.
  const copyIds: number[] = [];
  for (const [isDefault, deleted] of [
    [true, false],
    [false, false],
    [false, true],
  ] as const) {
    const { id } = await one<{ id: number }>(
      `INSERT INTO record_copies (friend_id, release_id, is_default, deleted_at)
       VALUES ($1,$2,$3, ${deleted ? "NOW()" : "NULL"}) RETURNING id`,
      [friend, RELEASE, isDefault],
    );
    copyIds.push(id);
  }
  const action = (copy: number, type: string, at: string, voided = false, sleeve?: string) =>
    dbQuery(
      `INSERT INTO record_actions (copy_id, friend_id, action_type, occurred_at, voided_at, sleeve_type)
       VALUES ($1,$2,$3,$4, ${voided ? "NOW()" : "NULL"}, $5)`,
      [copy, friend, type, at, sleeve ?? null],
    );
  await action(copyIds[0], "cleaned", "2026-04-02T00:00:00Z");
  await action(copyIds[0], "cleaned", "2026-08-02T00:00:00Z");
  await action(copyIds[0], "cleaned", "2026-09-02T00:00:00Z", true);
  await action(copyIds[1], "sleeved", "2026-05-02T00:00:00Z", false, "poly");
  await action(copyIds[2], "cleaned", "2026-05-03T00:00:00Z");
});

afterAll(async () => {
  if (enabled) {
    await dbQuery("DELETE FROM playlists WHERE id = ANY($1)", [playlistIds]);
    await dbQuery("DELETE FROM friends WHERE username = 'your-copy-1332'");
    await dbQuery("DELETE FROM users WHERE name IN ('yc-owner','yc-guest')");
  }
  await dbPool.end();
});

describe("playlists as a profile sees them", () => {
  dbTest("an owner sees household playlists and their own private ones, counted once", async () => {
    const rows = await playlistRepository.listPlaylistsForAlbum(friend, RELEASE, owner);
    expect(rows.map((r) => r.name)).toEqual(["yc household", "yc owner private"]);
    // t1 is on "household" twice and t2 once: two tracks, not three.
    expect(rows[0]).toMatchObject({
      track_count: 2,
      visibility: "household",
      owner_name: "yc-owner",
    });
    // t1 played 3 times, t2 twice: 5, whatever the duplicate row.
    expect(rows[0].play_count).toBe(5);
    expect(rows[1]).toMatchObject({ track_count: 1, play_count: 3 });
  });

  dbTest("another profile does not see, or count, someone else's private playlist", async () => {
    const rows = await playlistRepository.listPlaylistsForAlbum(friend, RELEASE, guest);
    expect(rows.map((r) => r.name)).toEqual(["yc guest private", "yc household"]);
    expect(rows.find((r) => r.name === "yc owner private")).toBeUndefined();
  });

  dbTest("never lists a playlist that only holds other records", async () => {
    const rows = await playlistRepository.listPlaylistsForAlbum(friend, RELEASE, owner);
    expect(rows.find((r) => r.name === "yc elsewhere")).toBeUndefined();
  });
});

describe("summaries", () => {
  dbTest("spins: every session of this record, first and last", async () => {
    const summary = await spinSessionRepository.summarizeForAlbum(friend, RELEASE);
    expect(summary.count).toBe(3);
    expect(new Date(summary.first_played_at as string).toISOString()).toBe(
      "2026-04-01T10:00:00.000Z",
    );
    expect(new Date(summary.last_played_at as string).toISOString()).toBe(
      "2026-06-01T10:00:00.000Z",
    );
    expect((await spinSessionRepository.summarizeForAlbum(friend, "nope")).count).toBe(0);
  });

  dbTest("care: per copy and type, leaving out voided actions and deleted copies", async () => {
    const rows = await recordActionRepository.summarizeByCopy(friend, RELEASE);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ action_type: "cleaned", count: 2, sleeve_type: null });
    expect(new Date(rows[0].last_at).toISOString()).toBe("2026-08-02T00:00:00.000Z");
    expect(rows[1]).toMatchObject({ action_type: "sleeved", count: 1, sleeve_type: "poly" });
  });
});

describe("getAlbumYourCopy", () => {
  dbTest("assembles the whole record, and 404s an unknown one", async () => {
    const result = await getAlbumYourCopy(RELEASE, friend, guest);
    expect(result?.events.map((e) => e.kind)).toEqual([
      "acquired",
      "first_spin",
      "care", // sleeved, May
      "latest_spin", // June
      "care", // cleaned, August
    ]);
    expect(result?.events[0]).toMatchObject({ purchase_price: "19.00", condition: "Mint" });
    expect(result?.spin_count).toBe(3);
    // Two live copies: care is labelled, and the deleted one never shows.
    expect(result?.copies).toHaveLength(2);
    expect(result?.playlists.map((p) => p.name)).toEqual(["yc guest private", "yc household"]);
    expect(await getAlbumYourCopy("missing", friend, guest)).toBeNull();
  });
});
