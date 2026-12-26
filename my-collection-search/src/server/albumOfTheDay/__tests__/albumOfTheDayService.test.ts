import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredDayWithPicks, StoredPick } from "@/server/repositories/albumOfTheDayRepository";
import {
  albumOfTheDayNotice,
  CATEGORY,
  formatBanner,
  openAlbumOfTheDayPick,
  readAlbumOfTheDay,
  readAlbumOfTheDayStats,
  runAlbumOfTheDay,
  startAlbumOfTheDay,
  type AlbumOfTheDayDeps,
} from "../albumOfTheDayService";
import type { PoolAlbumRow } from "../candidates";
import { readAlbumOfTheDayConfig } from "../config";
import { ENGINE_IDS } from "../engines";
import type { OutcomeSpin } from "../outcomes";
import type { DayPick } from "../picker";
import type { StatsPickRow } from "@/server/repositories/albumOfTheDayRepository";
import { albumRow } from "./fixtures";
import { albumOfTheDayRepository } from "@/server/repositories/albumOfTheDayRepository";

vi.mock("@/server/services/drainState", () => ({ isDraining: () => false }));

const USER = "user-1";
const FRIEND = 6;
const config = { ...readAlbumOfTheDayConfig({}, ENGINE_IDS), timeZone: "UTC" };

/** An in-memory repository with the real one's once-only semantics. */
function memoryRepo(albums: PoolAlbumRow[]) {
  const days = new Map<string, StoredDayWithPicks>();
  const spins: OutcomeSpin[] = [];
  const toPick = (date: string, p: DayPick): StoredPick => ({
    pick_date: date,
    slot: p.slot,
    engine: p.engine,
    album_id: p.albumId,
    friend_id: p.friendId,
    release_id: p.releaseId,
    title: p.title,
    artist: p.artist,
    sides: p.sides,
    side_level: p.sideLevel,
    reason: p.reason,
    score: p.score,
    fallback: p.fallback ?? null,
    hit_at: null,
    hit_spin_session_id: null,
    opened_at: null,
    library_identifier: null,
    cover_url: null,
  });
  const repo = {
    days,
    spins,
    inserts: 0,
    listPickProfiles: vi.fn(async () => [{ userId: USER, friendId: FRIEND }]),
    listPoolAlbums: vi.fn(async () => albums),
    // Half the shelf was played a year ago, so Rediscovery has records too.
    listLastPlayed: vi.fn(async () =>
      albums
        .filter((_, i) => i % 2 === 0)
        .map((a) => ({
          release_id: a.release_id,
          medium: "vinyl" as const,
          last_played_at: new Date("2025-12-01T20:00:00Z"),
        })),
    ),
    listSpinEventsSince: vi.fn(async () => []),
    listRecentPickArtists: vi.fn(async (_u: string, from: string, before: string) =>
      [...days.values()]
        .filter((d) => d.pick_date >= from && d.pick_date < before)
        .flatMap((d) => d.picks.map((p) => p.artist.toLowerCase())),
    ),
    findDay: vi.fn(async (_u: string, date: string) => days.get(date) ?? null),
    insertDay: vi.fn(
      async (input: { date: string; picks: DayPick[]; listenUntilMinutes: number }) => {
        const existing = days.get(input.date);
        if (existing) return { created: false, day: existing };
        repo.inserts++;
        const start =
          new Date(`${input.date}T00:00:00Z`).getTime() + input.listenUntilMinutes * 60_000;
        const day: StoredDayWithPicks = {
          pick_date: input.date,
          user_id: USER,
          friend_id: FRIEND,
          window_start: new Date(start),
          window_end: new Date(start + 86_400_000),
          created_at: new Date(`${input.date}T07:00:00Z`),
          notified_at: null,
          notification_id: null,
          vinyl_spins: null,
          fingerprinted_spins: null,
          evaluated_at: null,
          picks: input.picks.map((p) => toPick(input.date, p)),
        };
        days.set(input.date, day);
        return { created: true, day };
      },
    ),
    claimPush: vi.fn(async (_u: string, date: string) => {
      const day = days.get(date)!;
      if (day.notified_at) return false;
      day.notified_at = new Date(`${date}T07:00:00Z`);
      return true;
    }),
    releasePush: vi.fn(async (_u: string, date: string) => {
      days.get(date)!.notified_at = null;
    }),
    setNotificationId: vi.fn(async (_u: string, date: string, id: string) => {
      days.get(date)!.notification_id = id;
    }),
    listDueDays: vi.fn(async (_u: string, now: Date) =>
      [...days.values()].filter(
        (d) => d.window_start <= now && (!d.evaluated_at || d.evaluated_at < d.window_end),
      ),
    ),
    listSpinsBetween: vi.fn(async () => spins),
    saveOutcome: vi.fn(
      async (
        _u: string,
        date: string,
        outcome: {
          vinylSpins: number;
          fingerprintedSpins: number;
          hits: Array<{ slot: number; spinId: number; at: Date }>;
        },
        now: Date,
      ) => {
        const day = days.get(date)!;
        day.vinyl_spins = outcome.vinylSpins;
        day.fingerprinted_spins = outcome.fingerprintedSpins;
        day.evaluated_at = now;
        for (const p of day.picks) {
          const hit = outcome.hits.find((h) => h.slot === p.slot);
          p.hit_at = hit?.at ?? null;
          p.hit_spin_session_id = hit?.spinId ?? null;
        }
      },
    ),
  };
  return repo;
}

const library = () =>
  Array.from({ length: 8 }, (_, i) =>
    albumRow({ album_id: 100 + i, artist: `Artist ${i}`, title: `Record ${i}` }),
  );

let repo: ReturnType<typeof memoryRepo>;
let enqueue: ReturnType<typeof vi.fn>;
let prefs: Record<string, boolean>;
let now: Date;

const deps = (over: Partial<AlbumOfTheDayDeps> = {}): AlbumOfTheDayDeps => ({
  repo,
  enqueue: enqueue as unknown as AlbumOfTheDayDeps["enqueue"],
  getPreferences: async () => prefs,
  config,
  now: () => now,
  ...over,
});

beforeEach(() => {
  repo = memoryRepo(library());
  let n = 0;
  enqueue = vi.fn(async () => ({ id: `n${++n}`, created: true }));
  prefs = { [CATEGORY]: true };
  now = new Date("2026-12-22T07:05:00Z");
});

describe("runAlbumOfTheDay (#1627)", () => {
  it("stores three distinct picks and queues one banner", async () => {
    expect(await runAlbumOfTheDay(deps())).toEqual({ computed: 1, pushed: 1, evaluated: 1 });
    const day = repo.days.get("2026-12-22")!;
    expect(day.picks).toHaveLength(3);
    expect(new Set(day.picks.map((p) => p.album_id)).size).toBe(3);
    expect(new Set(day.picks.map((p) => p.engine)).size).toBe(3);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][0]).toMatchObject({
      userId: USER,
      category: CATEGORY,
      dedupeKey: "album_of_the_day:2026-12-22",
      title: `Album of the day: ${day.picks[0].title}`,
      deepLink: "groovenet://albums/of-the-day?date=2026-12-22",
    });
    expect(day.notification_id).toBe("n1");
  });

  it("picks for a profile without a library from the owner's pool, with its own ratings (#1695)", async () => {
    repo.listPickProfiles.mockResolvedValueOnce([{ userId: "household", friendId: FRIEND }]);
    expect(await runAlbumOfTheDay(deps())).toMatchObject({ computed: 1, pushed: 1 });
    expect(repo.listPoolAlbums).toHaveBeenCalledWith(FRIEND, "household", expect.anything());
    expect(repo.listRecentPickArtists.mock.calls[0][0]).toBe("household");
  });

  it("recomputes to the same rows and never pushes twice", async () => {
    await runAlbumOfTheDay(deps());
    const first = structuredClone(repo.days.get("2026-12-22")!.picks);
    now = new Date("2026-12-22T07:10:00Z");
    expect(await runAlbumOfTheDay(deps())).toMatchObject({ computed: 0, pushed: 0 });
    expect(repo.inserts).toBe(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(repo.days.get("2026-12-22")!.picks).toEqual(first);
  });

  it("makes the same picks when two colours compute at once", async () => {
    const other = memoryRepo(library());
    await runAlbumOfTheDay(deps());
    await runAlbumOfTheDay(deps({ repo: other }));
    const picks = (r: typeof repo) => r.days.get("2026-12-22")!.picks.map((p) => p.album_id);
    expect(picks(other)).toEqual(picks(repo));
  });

  it("waits for the push time", async () => {
    now = new Date("2026-12-22T06:59:00Z");
    expect(await runAlbumOfTheDay(deps())).toEqual({ computed: 0, pushed: 0, evaluated: 0 });
    expect(repo.insertDay).not.toHaveBeenCalled();
  });

  it("picks nothing for a profile with the category off", async () => {
    prefs = {};
    await runAlbumOfTheDay(deps());
    expect(repo.insertDay).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("stores an empty day without a push when nothing is left", async () => {
    repo = memoryRepo([]);
    expect(await runAlbumOfTheDay(deps())).toMatchObject({ computed: 1, pushed: 0 });
    expect(repo.claimPush).not.toHaveBeenCalled();
  });

  it("gives the claim back when queuing fails, and pushes on the next tick", async () => {
    enqueue.mockRejectedValueOnce(new Error("db down"));
    await expect(runAlbumOfTheDay(deps())).rejects.toThrow("db down");
    expect(repo.days.get("2026-12-22")!.notified_at).toBeNull();
    expect(await runAlbumOfTheDay(deps())).toMatchObject({ pushed: 1 });
  });

  it("leaves the push to the colour that claimed it", async () => {
    repo.claimPush.mockResolvedValueOnce(false);
    expect(await runAlbumOfTheDay(deps())).toMatchObject({ computed: 1, pushed: 0 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("counts a skipped banner as not pushed", async () => {
    enqueue.mockResolvedValueOnce({ id: "", created: false, skipped: true });
    expect(await runAlbumOfTheDay(deps())).toMatchObject({ pushed: 0 });
    expect(repo.claimPush).toHaveBeenCalledTimes(1);
  });

  it("leaves out yesterday's artists", async () => {
    await runAlbumOfTheDay(deps());
    const yesterday = repo.days.get("2026-12-22")!.picks.map((p) => p.artist);
    now = new Date("2026-12-23T07:05:00Z");
    await runAlbumOfTheDay(deps());
    const today = repo.days.get("2026-12-23")!.picks.map((p) => p.artist);
    expect(today.filter((a) => yesterday.includes(a))).toEqual([]);
    expect(repo.listRecentPickArtists).toHaveBeenLastCalledWith(USER, "2026-12-13", "2026-12-23");
  });

  it("logs hits until a run after the window closed", async () => {
    await runAlbumOfTheDay(deps());
    const day = repo.days.get("2026-12-22")!;
    const picked = day.picks[1];
    repo.spins.push(
      {
        id: 9,
        releaseId: picked.release_id,
        friendId: FRIEND,
        playedAt: new Date("2026-12-22T21:00:00Z"),
        medium: "vinyl",
        provenance: "automatic",
      },
      {
        id: 10,
        releaseId: "elsewhere",
        friendId: FRIEND,
        playedAt: new Date("2026-12-22T22:00:00Z"),
        medium: "vinyl",
        provenance: "manual",
      },
    );
    now = new Date("2026-12-22T22:30:00Z");
    await runAlbumOfTheDay(deps());
    expect(day.picks.map((p) => p.hit_spin_session_id)).toEqual([null, 9, null]);
    expect(day.vinyl_spins).toBe(2);
    expect(day.fingerprinted_spins).toBe(1);
    // After 03:00 the day is evaluated once more, then left alone.
    now = new Date("2026-12-23T03:05:00Z");
    expect((await runAlbumOfTheDay(deps())).evaluated).toBe(1);
    now = new Date("2026-12-23T03:10:00Z");
    prefs = {};
    expect((await runAlbumOfTheDay(deps())).evaluated).toBe(0);
  });
});

describe("formatBanner", () => {
  const pick = (over: Partial<StoredPick>): StoredPick => ({
    pick_date: "2026-12-22",
    slot: 1,
    engine: "rediscovery",
    album_id: 1,
    friend_id: 6,
    release_id: "123",
    title: "Hex",
    artist: "Bark Psychosis",
    sides: ["C", "D"],
    side_level: true,
    reason: "You played A–B on Tuesday; C–D are waiting",
    score: 1,
    fallback: null,
    hit_at: null,
    hit_spin_session_id: null,
    opened_at: null,
    library_identifier: "#0142",
    cover_url: null,
    ...over,
  });
  const day = (picks: StoredPick[]) => ({ date: "2026-12-22", picks });
  const three = [
    pick({}),
    pick({ slot: 2, engine: "never_spun", title: "Diamond Life", artist: "Sade", sides: [] }),
    pick({ slot: 3, engine: "random", title: "Moss", artist: "X", sides: ["B"] }),
  ];

  it("leads with the headline's sides, its identifier, and counts the others", () => {
    expect(formatBanner(day(three), false)).toEqual({
      title: "Album of the day: sides C–D of Hex",
      body: "#0142 · Bark Psychosis · You played A–B on Tuesday; C–D are waiting\n+2 more picks",
      deepLink: "groovenet://albums/of-the-day?date=2026-12-22",
    });
    expect(formatBanner(day(three), true).body).toBe(
      "#0142 · [Rediscovery] Bark Psychosis · You played A–B on Tuesday; C–D are waiting\n+2 more picks",
    );
  });

  it("leaves the identifier out when the album has none", () => {
    expect(formatBanner(day([pick({ library_identifier: null })]), false).body).toBe(
      "Bark Psychosis · You played A–B on Tuesday; C–D are waiting",
    );
  });

  it("has no second line for a single pick and says 'pick' for one more", () => {
    expect(formatBanner(day([pick({ sides: [] })]), false)).toMatchObject({
      title: "Album of the day: Hex",
      body: "#0142 · Bark Psychosis · You played A–B on Tuesday; C–D are waiting",
    });
    expect(formatBanner(day(three.slice(0, 2)), false).body).toMatch(/\n\+1 more pick$/);
  });
});

describe("readAlbumOfTheDay", () => {
  const stored = (over: Partial<StoredDayWithPicks> = {}): StoredDayWithPicks => ({
    pick_date: "2026-12-21",
    user_id: USER,
    friend_id: FRIEND,
    window_start: new Date("2026-12-21T03:00:00Z"),
    window_end: new Date("2026-12-22T03:00:00Z"),
    created_at: new Date("2026-12-21T07:00:00Z"),
    notified_at: new Date("2026-12-21T07:00:00Z"),
    notification_id: "n1",
    vinyl_spins: 2,
    fingerprinted_spins: 1,
    evaluated_at: new Date("2026-12-22T03:05:00Z"),
    picks: [
      {
        pick_date: "2026-12-21",
        slot: 1,
        engine: "never_spun",
        album_id: 5,
        friend_id: FRIEND,
        release_id: "r5",
        title: "Hex",
        artist: "Bark Psychosis",
        sides: [],
        side_level: false,
        reason: "Never played",
        score: 0.5,
        fallback: null,
        hit_at: new Date("2026-12-21T20:00:00Z"),
        hit_spin_session_id: 4,
        opened_at: new Date("2026-12-21T07:30:00Z"),
        library_identifier: "#0142",
        cover_url: "/api/covers/5.jpg",
      },
    ],
    ...over,
  });

  it("reads the last week up to today by default", async () => {
    const listDays = vi.fn(async () => [
      stored(),
      stored({
        pick_date: "2026-12-22",
        evaluated_at: null,
        notified_at: null,
        vinyl_spins: null,
        fingerprinted_spins: null,
        picks: [],
      }),
    ]);
    const result = await readAlbumOfTheDay(
      USER,
      {},
      {
        repo: { listDays, resolveLibraryFriendId: async () => 6 },
        timeZone: "UTC",
        now: () => now,
        getPreferences: async () => ({}),
      },
    );
    expect(listDays).toHaveBeenCalledWith(USER, "2026-12-16", "2026-12-22");
    expect(result).toMatchObject({
      time_zone: "UTC",
      push_time: "07:00",
      today: "2026-12-22",
      enabled: false,
      show_engine: false,
    });
    expect(result.days[0]).toMatchObject({
      date: "2026-12-21",
      notified_at: "2026-12-21T07:00:00.000Z",
      vinyl_day: true,
      hits: 1,
      picks: [
        {
          engine_label: "Never spun",
          hit_at: "2026-12-21T20:00:00.000Z",
          side_level: false,
          library_identifier: "#0142",
          cover_url: "/api/covers/5.jpg",
          opened_at: "2026-12-21T07:30:00.000Z",
        },
      ],
    });
    expect(result.days[1]).toMatchObject({ vinyl_day: null, notified_at: null, hits: 0 });
  });

  it("reads through the real repository by default", async () => {
    const { albumOfTheDayRepository: real } =
      await import("@/server/repositories/albumOfTheDayRepository");
    const listDays = vi.spyOn(real, "listDays").mockResolvedValue([]);
    const { notificationRepository } = await import("@/server/repositories/notificationRepository");
    const library = vi
      .spyOn(albumOfTheDayRepository, "resolveLibraryFriendId")
      .mockResolvedValue(6);
    const prefs = vi.spyOn(notificationRepository, "getPreferences").mockResolvedValue({
      [CATEGORY]: true,
    });
    expect(await readAlbumOfTheDay(USER, { date: "2026-12-22" })).toMatchObject({
      days: [],
      enabled: true,
    });
    expect((await readAlbumOfTheDay(USER, {})).days).toEqual([]);
    prefs.mockRestore();
    library.mockRestore();
    expect(listDays).toHaveBeenCalledWith(USER, "2026-12-16", "2026-12-22");
    listDays.mockRestore();
  });

  it("says whether the profile resolves to a library (#1695)", async () => {
    const listDays = vi.fn(async () => []);
    const read = (library: number | null) =>
      readAlbumOfTheDay(
        USER,
        {},
        {
          repo: { listDays, resolveLibraryFriendId: async () => library },
          getPreferences: async () => ({}),
        },
      );
    expect((await read(6)).has_library).toBe(true);
    expect((await read(null)).has_library).toBe(false);
  });

  it("takes a date and a day count", async () => {
    const listDays = vi.fn(async () => [stored({ vinyl_spins: 0 })]);
    const result = await readAlbumOfTheDay(
      USER,
      { date: "2026-12-10", days: 1 },
      {
        repo: { listDays, resolveLibraryFriendId: async () => 6 },
        getPreferences: async () => ({}),
      },
    );
    expect(listDays).toHaveBeenCalledWith(USER, "2026-12-10", "2026-12-10");
    expect(result.days[0].vinyl_day).toBe(false);
  });
});

describe("albumOfTheDayNotice (#1695)", () => {
  const repo = (id: number | null) => ({ resolveLibraryFriendId: vi.fn(async () => id) });
  it("explains a profile with the category on and no library", async () => {
    expect(await albumOfTheDayNotice(USER, true, { repo: repo(null) })).toMatch(
      /needs a library: connect Discogs/,
    );
  });
  it("is silent with a library, or with the category off", async () => {
    expect(await albumOfTheDayNotice(USER, true, { repo: repo(6) })).toBeNull();
    const off = repo(null);
    expect(await albumOfTheDayNotice(USER, false, { repo: off })).toBeNull();
    expect(off.resolveLibraryFriendId).not.toHaveBeenCalled();
  });
  it("reads the real repository by default", async () => {
    const spy = vi.spyOn(albumOfTheDayRepository, "resolveLibraryFriendId").mockResolvedValue(6);
    expect(await albumOfTheDayNotice(USER, true)).toBeNull();
    spy.mockRestore();
  });
});

describe("openAlbumOfTheDayPick (#1644)", () => {
  it("returns when the card was first opened", async () => {
    const markOpened = vi.fn(async () => new Date("2026-12-23T15:00:00Z"));
    expect(
      await openAlbumOfTheDayPick(USER, { date: "2026-12-23", slot: 2 }, { repo: { markOpened } }),
    ).toEqual({
      opened_at: "2026-12-23T15:00:00.000Z",
    });
    expect(markOpened).toHaveBeenCalledWith(USER, "2026-12-23", 2);
  });

  it("returns null for a pick that isn't there", async () => {
    const markOpened = vi.fn(async () => null);
    expect(
      await openAlbumOfTheDayPick(USER, { date: "2026-12-23", slot: 9 }, { repo: { markOpened } }),
    ).toBeNull();
  });

  it("goes through the real repository by default", async () => {
    const { albumOfTheDayRepository: real } =
      await import("@/server/repositories/albumOfTheDayRepository");
    const spy = vi.spyOn(real, "markOpened").mockResolvedValue(null);
    expect(await openAlbumOfTheDayPick(USER, { date: "2026-12-23", slot: 1 })).toBeNull();
    spy.mockRestore();
  });
});

describe("readAlbumOfTheDayStats (#1628)", () => {
  const row = (engine: string, hit: boolean, over: Partial<StatsPickRow> = {}): StatsPickRow => ({
    pick_date: "2026-12-10",
    slot: 1,
    engine,
    fallback: null,
    hit,
    final: true,
    ...over,
  });
  const repoWith = (picks: StatsPickRow[], first: { date: string; friendId: number } | null) => ({
    listStatsPicks: vi.fn(async () => picks),
    firstPickDate: vi.fn(async () => first),
    listVinylDays: vi.fn(async () => ["2026-12-05", "2026-11-20"]),
  });
  const now = () => new Date("2026-12-22T15:00:00Z");

  it("counts the window and the vinyl days around the first pick", async () => {
    const repo = repoWith(
      [row("random", true), row("rediscovery", false), row("ollama", false, { fallback: "error" })],
      { date: "2026-12-01", friendId: 6 },
    );
    const result = await readAlbumOfTheDayStats(
      USER,
      { days: 30 },
      {
        repo,
        now,
        timeZone: "UTC",
        listenUntilMinutes: 180,
      },
    );
    expect(repo.listStatsPicks).toHaveBeenCalledWith(USER, "2026-11-23", "2026-12-22");
    expect(result).toMatchObject({
      time_zone: "UTC",
      from: "2026-11-23",
      to: "2026-12-22",
      min_picks: 30,
    });
    expect(result.engines.map((e) => [e.engine, e.picks, e.fallbacks])).toEqual([
      ["rediscovery", 1, 0],
      ["random", 1, 0],
      ["ollama", 1, 1],
    ]);
    expect(result.verdict.status).toBe("not_enough_data");
    expect(result.vinyl_days.first_pick_date).toBe("2026-12-01");
    expect(result.vinyl_days.after?.vinyl_days).toBe(1);
    expect(result.vinyl_days.before?.vinyl_days).toBe(1);
    // The spin query covers the whole before and after span, in the install's zone.
    const [friend, from, to, zone, minutes] = repo.listVinylDays.mock.calls[0] as unknown as [
      number,
      Date,
      Date,
      string,
      number,
    ];
    expect([friend, zone, minutes]).toEqual([6, "UTC", 180]);
    expect(from.toISOString()).toBe("2026-11-08T00:00:00.000Z");
    expect(to.toISOString()).toBe("2026-12-24T00:00:00.000Z");
  });

  it("starts at a given date, defaults to 90 days, and skips the spin query before any pick", async () => {
    const repo = repoWith([], null);
    const since = await readAlbumOfTheDayStats(
      USER,
      { since: "2026-12-01" },
      { repo, now, timeZone: "UTC", listenUntilMinutes: 180 },
    );
    expect(since.from).toBe("2026-12-01");
    expect(since.verdict.status).toBe("no_picks");
    expect(since.vinyl_days.message).toContain("No picks yet");
    expect(repo.listVinylDays).not.toHaveBeenCalled();
    const fallback = await readAlbumOfTheDayStats(
      USER,
      {},
      { repo, now, timeZone: "UTC", listenUntilMinutes: 180 },
    );
    expect(fallback.from).toBe("2026-09-24");
  });

  it("reads through the real repository and the install's settings by default", async () => {
    const { albumOfTheDayRepository: real } =
      await import("@/server/repositories/albumOfTheDayRepository");
    const picks = vi.spyOn(real, "listStatsPicks").mockResolvedValue([]);
    const first = vi.spyOn(real, "firstPickDate").mockResolvedValue(null);
    const result = await readAlbumOfTheDayStats(USER, { days: 1 });
    expect(result.engines).toEqual([]);
    expect(picks).toHaveBeenCalled();
    picks.mockRestore();
    first.mockRestore();
  });
});

describe("startAlbumOfTheDay", () => {
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as Record<string, unknown>).__groovenetAlbumOfTheDay;
  });

  it("starts one timer per process and survives a failing run", async () => {
    vi.useFakeTimers();
    const { albumOfTheDayRepository } =
      await import("@/server/repositories/albumOfTheDayRepository");
    const list = vi
      .spyOn(albumOfTheDayRepository, "listPickProfiles")
      .mockRejectedValueOnce(new Error("no db"))
      .mockResolvedValue([]);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    startAlbumOfTheDay();
    startAlbumOfTheDay();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(error).toHaveBeenCalledWith("[album-of-the-day] run failed:", "no db");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(list).toHaveBeenCalledTimes(2);
    list.mockRestore();
    error.mockRestore();
  });

  it("runs with the real dependencies and logs a picked day", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    const { albumOfTheDayRepository: real } =
      await import("@/server/repositories/albumOfTheDayRepository");
    const { notificationRepository } = await import("@/server/repositories/notificationRepository");
    const spies = [
      vi.spyOn(real, "listPickProfiles").mockResolvedValue([{ userId: USER, friendId: FRIEND }]),
      vi.spyOn(notificationRepository, "getPreferences").mockResolvedValue({ [CATEGORY]: true }),
      vi.spyOn(real, "findDay").mockResolvedValue(null),
      vi.spyOn(real, "listPoolAlbums").mockResolvedValue([]),
      vi.spyOn(real, "listLastPlayed").mockResolvedValue([]),
      vi.spyOn(real, "listSpinEventsSince").mockResolvedValue([]),
      vi.spyOn(real, "listRecentPickArtists").mockResolvedValue([]),
      vi.spyOn(real, "insertDay").mockImplementation(async (input) => ({
        created: true,
        day: { ...(await repo.insertDay(input)).day, picks: [] },
      })),
      vi.spyOn(real, "listDueDays").mockResolvedValue([]),
    ];
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    startAlbumOfTheDay();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(info).toHaveBeenCalledWith("[album-of-the-day] 1 day(s) picked, 0 banner(s) queued");
    for (const spy of [...spies, info]) spy.mockRestore();
  });

  it("skips a tick while the last one still runs", async () => {
    vi.useFakeTimers();
    const { albumOfTheDayRepository: real } =
      await import("@/server/repositories/albumOfTheDayRepository");
    let release: (v: []) => void = () => {};
    const list = vi
      .spyOn(real, "listPickProfiles")
      .mockImplementationOnce(() => new Promise((r) => (release = r)))
      .mockResolvedValue([]);
    startAlbumOfTheDay();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(list).toHaveBeenCalledTimes(1);
    release([]);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(list).toHaveBeenCalledTimes(2);
    list.mockRestore();
  });

  it("reports a failure that isn't an Error", async () => {
    vi.useFakeTimers();
    const { albumOfTheDayRepository: real } =
      await import("@/server/repositories/albumOfTheDayRepository");
    const list = vi.spyOn(real, "listPickProfiles").mockRejectedValue("offline");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    startAlbumOfTheDay();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(error).toHaveBeenCalledWith("[album-of-the-day] run failed:", "offline");
    list.mockRestore();
    error.mockRestore();
  });
});
