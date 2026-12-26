/**
 * Album of the day against a real Postgres (#1627): the pool query's filters
 * (owned, format, track count, the profile's ratings), spin history, the
 * listening-day window computed in the install's zone, a day written once by
 * two concurrent writers (both blue/green colours, #1477), the push claimed
 * once, outcomes saved and re-saved, and a full timer run that leaves exactly
 * one outbox row after two passes. Run with `just db-test albumOfTheDay`; CI
 * runs it too. Nothing is delivered: no drainer runs here.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { runAlbumOfTheDay } from "@/server/albumOfTheDay/albumOfTheDayService";
import { readAlbumOfTheDayConfig } from "@/server/albumOfTheDay/config";
import { ENGINE_IDS } from "@/server/albumOfTheDay/engines";
import type { DayPick } from "@/server/albumOfTheDay/picker";
import { albumOfTheDayRepository as repo } from "../albumOfTheDayRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

const USERNAME = "aotd1627-test";
let userId = "";
let friendId = 0;
const albumIds: Record<string, number> = {};

async function cleanup() {
  await dbQuery("DELETE FROM users WHERE name = $1", [USERNAME]);
  await dbQuery("DELETE FROM friends WHERE username = $1", [USERNAME]);
}

async function addAlbum(
  releaseId: string,
  artist: string,
  positions: string[],
  over: { ownership?: string; format?: string; rating?: number } = {},
) {
  const { rows } = await dbQuery<{ id: number }>(
    `INSERT INTO albums (release_id, friend_id, title, artist, format, ownership, album_rating)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [
      releaseId,
      friendId,
      `Title ${releaseId}`,
      artist,
      over.format ?? "Vinyl",
      over.ownership ?? "owned",
      over.rating ?? 0,
    ],
  );
  albumIds[releaseId] = rows[0].id;
  for (const [i, position] of positions.entries()) {
    await dbQuery(
      `INSERT INTO tracks (track_id, title, artist, username, friend_id, release_id, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [`${releaseId}-${i}`, `Track ${i}`, artist, USERNAME, friendId, releaseId, position],
    );
  }
}

async function addSpin(
  releaseId: string,
  trackIndexes: number[],
  playedAt: string,
  medium = "vinyl",
) {
  const { rows } = await dbQuery<{ id: number }>(
    `INSERT INTO spin_sessions (friend_id, release_id, medium, selection_mode, played_at)
     VALUES ($1, $2, $3, 'tracks', $4) RETURNING id`,
    [friendId, releaseId, medium, playedAt],
  );
  for (const [ordinal, i] of trackIndexes.entries()) {
    await dbQuery(
      `INSERT INTO track_spin_events (session_id, friend_id, release_id, track_id, played_at, ordinal,
         side_key, title_snapshot, artist_snapshot, album_snapshot)
       VALUES ($1, $2, $3, $4, $5, $6, NULL, 't', 'a', 'b')`,
      [rows[0].id, friendId, releaseId, `${releaseId}-${i}`, playedAt, ordinal],
    );
  }
  return rows[0].id;
}

const pick = (slot: number, releaseId: string, artist: string): DayPick => ({
  slot,
  engine: "random",
  albumId: albumIds[releaseId],
  releaseId,
  friendId,
  title: `Title ${releaseId}`,
  artist,
  sides: [],
  sideLevel: true,
  reason: "test",
  score: 0.5,
});

beforeAll(async () => {
  if (!enabled) return;
  await cleanup();
  const friend = await dbQuery<{ id: number }>(
    "INSERT INTO friends (username) VALUES ($1) RETURNING id",
    [USERNAME],
  );
  friendId = friend.rows[0].id;
  const user = await dbQuery<{ id: string }>(
    "INSERT INTO users (name, discogs_username) VALUES ($1, $1) RETURNING id",
    [USERNAME],
  );
  userId = user.rows[0].id;
  const sides = ["A1", "A2", "B1", "B2", "C1", "C2", "D1", "D2"];
  await addAlbum("aotd-2lp", "Bark Psychosis", sides);
  await addAlbum("aotd-lp", "Sade", ["A1", "A2", "A3", "B1", "B2"], { rating: 4 });
  await addAlbum("aotd-cd", "Plaid", ["1", "2", "3", "4", "5"], { format: "CD" });
  await addAlbum("aotd-numbered", "Moss", ["1", "2", "3", "4", "5"]);
  await addAlbum("aotd-single", "Tiny", ["A", "B"]);
  await addAlbum("aotd-wanted", "Want", sides, { ownership: "wanted" });
  await addAlbum("aotd-tape", "Tape", sides, { format: "Cassette" });
  await addAlbum("aotd-other", "Other", sides);
  await addAlbum("aotd-fourth", "Fourth", sides);
  await dbQuery(
    `INSERT INTO track_ratings (user_id, track_id, friend_id, rating) VALUES ($1, 'aotd-2lp-0', $2, 5), ($1, 'aotd-2lp-1', $2, 3)`,
    [userId, friendId],
  );
});

afterAll(async () => {
  if (!enabled) return;
  await cleanup();
  await dbPool.end();
});

describe("album of the day repository (#1627)", () => {
  dbTest("finds the profile's library", async () => {
    expect(await repo.listPickProfiles()).toContainEqual({ userId, friendId });
  });

  dbTest("pools owned vinyl with enough tracks, with the profile's ratings", async () => {
    const pool = await repo.listPoolAlbums(friendId, userId, { formats: ["vinyl"], minTracks: 5 });
    const byRelease = Object.fromEntries(pool.map((a) => [a.release_id, a]));
    expect(Object.keys(byRelease).sort()).toEqual([
      "aotd-2lp",
      "aotd-fourth",
      "aotd-lp",
      "aotd-numbered",
      "aotd-other",
    ]);
    expect(byRelease["aotd-2lp"].avg_track_rating).toBe(4);
    expect(byRelease["aotd-2lp"].album_rating).toBeNull();
    expect(byRelease["aotd-lp"].album_rating).toBe(4);
    expect(byRelease["aotd-2lp"].tracks).toHaveLength(8);
    expect(byRelease["aotd-2lp"].tracks[0]).toEqual({ track_id: "aotd-2lp-0", position: "A1" });
    const withSingles = await repo.listPoolAlbums(friendId, userId, {
      formats: ["vinyl", "cd"],
      minTracks: 0,
    });
    expect(withSingles.map((a) => a.release_id)).toContain("aotd-single");
  });

  dbTest("reads spin history by medium", async () => {
    await addSpin("aotd-2lp", [0, 2], "2026-12-20T20:00:00Z");
    await addSpin("aotd-2lp", [4], "2026-12-21T20:00:00Z", "digital");
    const last = await repo.listLastPlayed(friendId);
    expect(last.map((r) => [r.release_id, r.medium]).sort()).toEqual([
      ["aotd-2lp", "digital"],
      ["aotd-2lp", "vinyl"],
    ]);
    const events = await repo.listSpinEventsSince(friendId, new Date("2026-12-01T00:00:00Z"));
    expect(events.map((e) => [e.track_id, e.medium]).sort()).toEqual([
      ["aotd-2lp-0", "vinyl"],
      ["aotd-2lp-2", "vinyl"],
      ["aotd-2lp-4", "digital"],
    ]);
  });

  dbTest(
    "writes a day once when two colours race, with the window in the install's zone",
    async () => {
      const input = {
        userId,
        friendId,
        date: "2026-12-22",
        listenUntilMinutes: 180,
        timeZone: "America/Los_Angeles",
        picks: [pick(1, "aotd-lp", "Sade"), pick(2, "aotd-other", "Other")],
      };
      const [a, b] = await Promise.all([
        repo.insertDay(input),
        repo.insertDay({ ...input, picks: [pick(1, "aotd-fourth", "Fourth")] }),
      ]);
      expect([a.created, b.created].sort()).toEqual([false, true]);
      expect(a.day.picks.map((p) => p.release_id)).toEqual(b.day.picks.map((p) => p.release_id));
      const day = (await repo.findDay(userId, "2026-12-22"))!;
      expect(day.window_start.toISOString()).toBe("2026-12-22T11:00:00.000Z");
      expect(day.window_end.toISOString()).toBe("2026-12-23T11:00:00.000Z");
      expect(await repo.listRecentPickArtists(userId, "2026-12-12", "2026-12-23")).toEqual(
        expect.arrayContaining([expect.any(String)]),
      );
      expect(await repo.listRecentPickArtists(userId, "2026-12-12", "2026-12-22")).toEqual([]);
    },
  );

  dbTest("claims the push once across two callers", async () => {
    const claims = await Promise.all([
      repo.claimPush(userId, "2026-12-22"),
      repo.claimPush(userId, "2026-12-22"),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    await repo.releasePush(userId, "2026-12-22");
    expect(await repo.claimPush(userId, "2026-12-22")).toBe(true);
    await repo.setNotificationId(userId, "2026-12-22", "n-1");
    await repo.releasePush(userId, "2026-12-22");
    const day = (await repo.findDay(userId, "2026-12-22"))!;
    expect(day.notification_id).toBe("n-1");
    expect(day.notified_at).not.toBeNull();
  });

  dbTest("saves and re-saves an outcome, and lists due days", async () => {
    const spinId = await addSpin("aotd-lp", [0], "2026-12-22T20:00:00Z");
    const spins = await repo.listSpinsBetween(
      friendId,
      new Date("2026-12-22T11:00:00Z"),
      new Date("2026-12-23T11:00:00Z"),
    );
    expect(spins).toEqual([
      expect.objectContaining({
        id: spinId,
        releaseId: "aotd-lp",
        medium: "vinyl",
        provenance: "manual",
      }),
    ]);
    const due = await repo.listDueDays(userId, new Date("2026-12-22T12:00:00Z"));
    expect(due.map((d) => d.pick_date)).toEqual(["2026-12-22"]);
    const at = new Date("2026-12-22T20:00:00Z");
    await repo.saveOutcome(
      userId,
      "2026-12-22",
      { vinylSpins: 1, fingerprintedSpins: 1, hits: [{ slot: 1, spinId, at }] },
      new Date("2026-12-22T21:00:00Z"),
    );
    let [day] = await repo.listDays(userId, "2026-12-16", "2026-12-22");
    expect(day.vinyl_spins).toBe(1);
    expect(day.picks.map((p) => p.hit_spin_session_id)).toEqual([spinId, null]);
    expect(day.picks[0].hit_at?.toISOString()).toBe(at.toISOString());
    // Evaluated before the window closed: still due. A spin deleted since clears its hit.
    expect(await repo.listDueDays(userId, new Date("2026-12-22T22:00:00Z"))).toHaveLength(1);
    await repo.saveOutcome(
      userId,
      "2026-12-22",
      { vinylSpins: 0, fingerprintedSpins: 0, hits: [] },
      new Date("2026-12-23T12:00:00Z"),
    );
    [day] = await repo.listDays(userId, "2026-12-16", "2026-12-22");
    expect(day.picks.every((p) => p.hit_at === null)).toBe(true);
    expect(await repo.listDueDays(userId, new Date("2026-12-23T13:00:00Z"))).toEqual([]);
  });
});

describe("album of the day timer (#1627)", () => {
  dbTest("picks a day once and leaves one outbox row after two runs", async () => {
    await dbQuery(
      `INSERT INTO notification_preferences (user_id, category, enabled) VALUES ($1, 'album_of_the_day', true)`,
      [userId],
    );
    const config = { ...readAlbumOfTheDayConfig({}, ENGINE_IDS), timeZone: "UTC" };
    const now = () => new Date("2026-12-24T08:00:00Z");
    const first = await runAlbumOfTheDay({ config, now });
    const second = await runAlbumOfTheDay({ config, now });
    expect(first.pushed).toBe(1);
    expect(second).toMatchObject({ computed: 0, pushed: 0 });
    const day = (await repo.findDay(userId, "2026-12-24"))!;
    expect(day.picks.length).toBeGreaterThan(0);
    expect(new Set(day.picks.map((p) => p.album_id)).size).toBe(day.picks.length);
    const { rows } = await dbQuery(
      `SELECT title FROM notifications WHERE user_id = $1 AND category = 'album_of_the_day'`,
      [userId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toMatch(/^Album of the day: /);
  });
});

describe("album of the day, household profiles (#1695)", () => {
  const HOUSEHOLD = "aotd1695-household";
  const DATE = "2026-12-25";
  let householdId = "";

  const insert = (user: string, date: string, releaseId: string, artist: string) =>
    repo.insertDay({
      userId: user,
      friendId,
      date,
      listenUntilMinutes: 180,
      timeZone: "UTC",
      picks: [pick(1, releaseId, artist)],
    });

  afterAll(async () => {
    if (!enabled) return;
    await dbQuery("DELETE FROM users WHERE name = $1", [HOUSEHOLD]);
    await dbQuery("UPDATE users SET is_owner = false WHERE name = $1", [USERNAME]);
  });

  dbTest("a profile with no library of its own gets the owner's", async () => {
    await dbQuery("UPDATE users SET is_owner = false WHERE is_owner");
    await dbQuery("UPDATE users SET is_owner = true WHERE id = $1", [userId]);
    householdId = (
      await dbQuery<{ id: string }>(
        "INSERT INTO users (name, discogs_username) VALUES ($1, NULL) RETURNING id",
        [HOUSEHOLD],
      )
    ).rows[0].id;
    expect(await repo.resolveLibraryFriendId(userId)).toBe(friendId);
    expect(await repo.resolveLibraryFriendId(householdId)).toBe(friendId);
    expect(await repo.resolveLibraryFriendId("00000000-0000-0000-0000-000000000000")).toBeNull();
    const profiles = await repo.listPickProfiles();
    expect(profiles).toContainEqual({ userId, friendId });
    expect(profiles).toContainEqual({ userId: householdId, friendId });
  });

  dbTest("each profile gets its own day for the same date from one library", async () => {
    const [mine, hers] = await Promise.all([
      insert(userId, DATE, "aotd-2lp", "Bark Psychosis"),
      insert(householdId, DATE, "aotd-lp", "Sade"),
    ]);
    expect([mine.created, hers.created]).toEqual([true, true]);
    expect((await insert(householdId, DATE, "aotd-other", "Other")).created).toBe(false);
    expect((await repo.findDay(userId, DATE))!.picks[0].release_id).toBe("aotd-2lp");
    expect((await repo.findDay(householdId, DATE))!.picks[0].release_id).toBe("aotd-lp");
    // Artist cooldown and ratings stay per profile.
    expect(await repo.listRecentPickArtists(householdId, DATE, "2026-12-26")).toEqual(["sade"]);
    const pool = await repo.listPoolAlbums(friendId, householdId, {
      formats: ["vinyl"],
      minTracks: 5,
    });
    expect(pool.find((a) => a.release_id === "aotd-2lp")!.avg_track_rating).toBeNull();
  });

  dbTest("with no owner library, a profile without its own is left out", async () => {
    await dbQuery("UPDATE users SET is_owner = false WHERE id = $1", [userId]);
    await dbQuery("UPDATE users SET discogs_username = NULL WHERE id = $1", [userId]);
    await dbQuery("UPDATE users SET is_owner = true WHERE id = $1", [householdId]);
    const profiles = await repo.listPickProfiles();
    expect(profiles.some((p) => p.userId === householdId)).toBe(false);
    expect(await repo.resolveLibraryFriendId(householdId)).toBeNull();
    await dbQuery("UPDATE users SET discogs_username = $2 WHERE id = $1", [userId, USERNAME]);
  });
});

describe("album of the day, phase 2 (#1628)", () => {
  dbTest("stores why the Ollama engine fell back, and nothing for any other pick", async () => {
    const input = {
      userId,
      friendId,
      date: "2026-11-10",
      listenUntilMinutes: 180,
      timeZone: "America/Los_Angeles",
      picks: [
        {
          ...pick(1, "aotd-2lp", "Bark Psychosis"),
          engine: "ollama",
          fallback: "invalid" as const,
        },
        pick(2, "aotd-other", "Other"),
      ],
    };
    const { created } = await repo.insertDay(input);
    expect(created).toBe(true);
    const stored = (await repo.findDay(userId, "2026-11-10"))!;
    expect(stored.picks.map((p) => [p.engine, p.fallback])).toEqual([
      ["ollama", "invalid"],
      ["random", null],
    ]);
    // The column only takes the three recorded reasons.
    await expect(
      dbQuery(`UPDATE album_of_the_day_picks SET fallback = 'because' WHERE user_id = $1`, [
        userId,
      ]),
    ).rejects.toThrow();
  });

  dbTest("lists picks for the stats, final only once evaluated after the window", async () => {
    const day = async () => repo.listStatsPicks(userId, "2026-11-10", "2026-11-10");
    expect((await day()).map((p) => [p.engine, p.fallback, p.hit, p.final])).toEqual([
      ["ollama", "invalid", false, false],
      ["random", null, false, false],
    ]);
    const at = new Date("2026-11-10T20:00:00Z");
    const spinId = await addSpin("aotd-other", [0], at.toISOString());
    const outcome = { vinylSpins: 1, fingerprintedSpins: 1, hits: [{ slot: 2, spinId, at }] };
    // Evaluated before the window (03:00 PST the next morning) closed: a hit, not final yet.
    await repo.saveOutcome(userId, "2026-11-10", outcome, new Date("2026-11-11T01:00:00Z"));
    expect((await day()).map((p) => [p.hit, p.final])).toEqual([
      [false, false],
      [true, false],
    ]);
    await repo.saveOutcome(userId, "2026-11-10", outcome, new Date("2026-11-12T00:00:00Z"));
    expect((await day()).map((p) => [p.hit, p.final])).toEqual([
      [false, true],
      [true, true],
    ]);
    expect(await repo.listStatsPicks(userId, "2026-11-11", "2026-11-30")).toEqual([]);
  });

  dbTest("finds the first pick date", async () => {
    expect(await repo.firstPickDate(userId)).toEqual({ date: "2026-11-10", friendId });
    expect(await repo.firstPickDate("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  dbTest("lists vinyl days in the install's zone, a day running 03:00 to 03:00", async () => {
    // 01:00 PST on the 21st still belongs to the 20th; 03:30 PST starts the 21st.
    await addSpin("aotd-fourth", [0], "2026-12-21T09:00:00Z");
    await addSpin("aotd-fourth", [1], "2026-12-21T11:30:00Z");
    const days = await repo.listVinylDays(
      friendId,
      new Date("2026-12-19T00:00:00Z"),
      new Date("2026-12-24T00:00:00Z"),
      "America/Los_Angeles",
      180,
    );
    // The digital spin of the 21st (aotd-2lp) never counts.
    expect(days).toEqual(["2026-12-20", "2026-12-21", "2026-12-22"]);
    const utc = await repo.listVinylDays(
      friendId,
      new Date("2026-12-19T00:00:00Z"),
      new Date("2026-12-24T00:00:00Z"),
      "UTC",
      0,
    );
    expect(utc).toEqual(["2026-12-20", "2026-12-21", "2026-12-22"]);
  });

  dbTest("reads the text, years and facts the Ollama engine sends", async () => {
    const { rows } = await dbQuery<{ id: number }>(
      `INSERT INTO albums (release_id, friend_id, title, artist, format, ownership, genres, styles, year)
       VALUES ('99016280', $1, 'Texted', 'Texted Artist', 'Vinyl', 'owned', ARRAY['Jazz'], ARRAY['Modal'], '1972')
       RETURNING id`,
      [friendId],
    );
    const albumId = rows[0].id;
    await dbQuery(
      `INSERT INTO album_release_facts (album_id, notes_text, source_hash) VALUES ($1, 'Recorded in one night.', 'h')`,
      [albumId],
    );
    await dbQuery(
      `INSERT INTO album_fact_extractions (discogs_release_id, status, input_hash, model, model_digest, prompt_hash, options)
       VALUES (99016280, 'extracted', 'h', 'm', 'd', 'p', '{}')`,
    );
    await dbQuery(
      `INSERT INTO album_extracted_facts (discogs_release_id, field, extracted_value, value_key, edited_value, status, source, passage)
       VALUES (99016280, 'scene', 'Spiritual jazz', 'a', NULL, 'extracted', 'discogs_notes', 'p'),
              (99016280, 'region', 'Detroit', 'b', 'Motor City', 'edited', 'discogs_notes', 'p'),
              (99016280, 'vocals', 'instrumental', 'c', NULL, 'hidden', 'discogs_notes', 'p')`,
    );
    const text = await repo.listAlbumText([albumId, albumIds["aotd-lp"], 0]);
    const byId = new Map(text.map((t) => [t.album_id, t]));
    expect(byId.get(albumId)).toMatchObject({
      genres: ["Jazz"],
      styles: ["Modal"],
      year: "1972",
      notes_text: "Recorded in one night.",
      wiki_extract: null,
      // Owner edits win, hidden facts are left out.
      facts: ["Spiritual jazz", "Motor City"],
    });
    // A release id that isn't a Discogs number has no facts and is never cast.
    expect(byId.get(albumIds["aotd-lp"])).toMatchObject({ notes_text: null, facts: [] });
    expect(byId.size).toBe(2);
    await dbQuery(`DELETE FROM album_fact_extractions WHERE discogs_release_id = 99016280`);
  });
});

describe("album of the day, Today's picks (#1644)", () => {
  dbTest("reads each pick's identifier and cover live, and records the first open", async () => {
    await dbQuery(
      `UPDATE albums SET library_identifier = '  LP-0142 ', audio_file_album_art_url = '/api/covers/142.jpg' WHERE id = $1`,
      [albumIds["aotd-2lp"]],
    );
    await dbQuery(
      `UPDATE albums SET library_identifier = '   ', album_thumbnail = 'https://img.example/other.jpg' WHERE id = $1`,
      [albumIds["aotd-other"]],
    );
    await repo.insertDay({
      userId,
      friendId,
      date: "2026-10-05",
      listenUntilMinutes: 180,
      timeZone: "UTC",
      picks: [pick(1, "aotd-2lp", "Bark Psychosis"), pick(2, "aotd-other", "Other")],
    });
    const read = async () => (await repo.listDays(userId, "2026-10-05", "2026-10-05"))[0].picks;
    expect((await read()).map((p) => [p.library_identifier, p.cover_url, p.opened_at])).toEqual([
      ["LP-0142", "/api/covers/142.jpg", null],
      [null, "https://img.example/other.jpg", null],
    ]);

    // An edit on the album page shows at once.
    await dbQuery(`UPDATE albums SET library_identifier = 'LP-0999' WHERE id = $1`, [
      albumIds["aotd-other"],
    ]);
    expect((await read())[1].library_identifier).toBe("LP-0999");

    const first = await repo.markOpened(userId, "2026-10-05", 2);
    expect(first).toBeInstanceOf(Date);
    // A later open keeps the first time, and only that pick is marked.
    expect(await repo.markOpened(userId, "2026-10-05", 2)).toEqual(first);
    expect((await read()).map((p) => p.opened_at)).toEqual([null, first]);
    expect(await repo.markOpened(userId, "2026-10-05", 3)).toBeNull();
    expect(await repo.markOpened(userId, "2026-10-04", 2)).toBeNull();
  });

  dbTest("an outcome re-save leaves the open alone", async () => {
    const at = new Date("2026-10-05T20:00:00Z");
    const outcome = { vinylSpins: 1, fingerprintedSpins: 1, hits: [{ slot: 1, spinId: 0, at }] };
    const spinId = await addSpin("aotd-2lp", [0], at.toISOString());
    outcome.hits[0].spinId = spinId;
    await repo.saveOutcome(userId, "2026-10-05", outcome, new Date("2026-10-06T04:00:00Z"));
    const picks = (await repo.listDays(userId, "2026-10-05", "2026-10-05"))[0].picks;
    expect(picks.map((p) => [p.hit_at !== null, p.opened_at !== null])).toEqual([
      [true, false],
      [false, true],
    ]);
  });
});
