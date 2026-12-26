import { beforeEach, describe, expect, it, vi } from "vitest";
import { albumOfTheDayRepository as repo } from "../albumOfTheDayRepository";

const dbQuery = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery,
  withDbTransaction: (fn: (client: { query: typeof clientQuery }) => unknown) =>
    fn({ query: clientQuery }),
}));

const day = (date = "2026-12-22") => ({
  pick_date: date,
  user_id: "u1",
  friend_id: 6,
  window_start: new Date(),
  window_end: new Date(),
  created_at: new Date(),
  notified_at: null,
  notification_id: null,
  vinyl_spins: null,
  fingerprinted_spins: null,
  evaluated_at: null,
});
const pickRow = (date: string, slot: number) => ({ pick_date: date, slot, engine: "random" });
const pick = {
  slot: 1,
  engine: "random",
  albumId: 5,
  releaseId: "r5",
  friendId: 6,
  title: "Hex",
  artist: "Bark Psychosis",
  sides: ["C"],
  sideLevel: true,
  reason: "why",
  score: 0.4,
};
const insertInput = {
  userId: "u1",
  friendId: 6,
  date: "2026-12-22",
  listenUntilMinutes: 180,
  timeZone: "UTC",
  picks: [pick],
};

beforeEach(() => vi.resetAllMocks());

describe("albumOfTheDayRepository (#1627)", () => {
  it("lists profiles with a library: their own, else the owner's (#1695)", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ user_id: "u1", friend_id: 6 }] });
    expect(await repo.listPickProfiles()).toEqual([{ userId: "u1", friendId: 6 }]);
    const sql = dbQuery.mock.calls[0][0];
    expect(sql).toContain("lower(own.username) = lower(u.discogs_username)");
    expect(sql).toContain("COALESCE(own.id, owner_lib.id)");
    expect(sql).toContain("ou.is_owner");
  });

  it("resolves one profile's library with the same rule", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ friend_id: 9 }] });
    expect(await repo.resolveLibraryFriendId("u2")).toBe(9);
    expect(dbQuery.mock.calls[0][0]).toContain("COALESCE(own.id, owner_lib.id)");
    expect(dbQuery.mock.calls[0][1]).toEqual(["u2"]);
    dbQuery.mockResolvedValueOnce({ rows: [{ friend_id: null }] });
    expect(await repo.resolveLibraryFriendId("u2")).toBeNull();
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.resolveLibraryFriendId("gone")).toBeNull();
  });

  it("passes the pool filters through", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ album_id: 1 }] });
    expect(await repo.listPoolAlbums(6, "u1", { formats: ["vinyl"], minTracks: 5 })).toEqual([
      { album_id: 1 },
    ]);
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("a.ownership = 'owned'");
    expect(params).toEqual([6, "u1", ["vinyl"], 5]);
  });

  it("reads spin history and recent artists", async () => {
    dbQuery
      .mockResolvedValueOnce({ rows: [{ release_id: "r1" }] })
      .mockResolvedValueOnce({ rows: [{ track_id: "t" }] })
      .mockResolvedValueOnce({ rows: [{ artist: "sade" }] });
    const since = new Date();
    expect(await repo.listLastPlayed(6)).toEqual([{ release_id: "r1" }]);
    expect(await repo.listSpinEventsSince(6, since)).toEqual([{ track_id: "t" }]);
    expect(await repo.listRecentPickArtists("u1", "2026-12-12", "2026-12-22")).toEqual(["sade"]);
    expect(dbQuery.mock.calls[1][1]).toEqual([6, since]);
    expect(dbQuery.mock.calls[2][1]).toEqual(["u1", "2026-12-12", "2026-12-22"]);
  });

  it("finds a day with its picks, or nothing", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.findDay("u1", "2026-12-22")).toBeNull();
    dbQuery
      .mockResolvedValueOnce({ rows: [day()] })
      .mockResolvedValueOnce({ rows: [pickRow("2026-12-22", 1), pickRow("2026-12-22", 2)] });
    const found = await repo.findDay("u1", "2026-12-22");
    expect(found?.picks.map((p) => p.slot)).toEqual([1, 2]);
  });

  it("inserts a day and its picks under a lock", async () => {
    clientQuery
      .mockResolvedValueOnce({ rows: [] }) // lock
      .mockResolvedValueOnce({ rows: [] }) // existing
      .mockResolvedValueOnce({ rows: [day()] }) // insert day
      .mockResolvedValueOnce({ rows: [] }) // insert pick
      .mockResolvedValueOnce({ rows: [pickRow("2026-12-22", 1)] });
    const result = await repo.insertDay(insertInput);
    expect(result.created).toBe(true);
    expect(result.day.picks).toHaveLength(1);
    expect(clientQuery.mock.calls[0]).toEqual([
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      ["album_of_the_day:u1:2026-12-22"],
    ]);
    expect(clientQuery.mock.calls[2][1]).toEqual(["2026-12-22", "u1", 6, 180, "UTC"]);
    expect(clientQuery.mock.calls[3][1]).toEqual([
      "2026-12-22",
      "u1",
      1,
      "random",
      5,
      6,
      "r5",
      "Hex",
      "Bark Psychosis",
      ["C"],
      true,
      "why",
      0.4,
      null,
    ]);
  });

  it("stores why the Ollama engine fell back", async () => {
    clientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [day()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    await repo.insertDay({
      ...insertInput,
      picks: [{ ...pick, engine: "ollama", fallback: "invalid" }],
    });
    expect(clientQuery.mock.calls[3][0]).toContain("fallback");
    expect(clientQuery.mock.calls[3][1].at(-1)).toBe("invalid");
  });

  it("returns the stored day when another writer got there first", async () => {
    clientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [day()] })
      .mockResolvedValueOnce({ rows: [] });
    const result = await repo.insertDay(insertInput);
    expect(result).toMatchObject({ created: false, day: { picks: [] } });
    expect(clientQuery).toHaveBeenCalledTimes(3);
  });

  it("claims, releases and records the push", async () => {
    dbQuery
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 0 })
      .mockResolvedValueOnce({})
      .mockResolvedValue({ rowCount: 1 });
    expect(await repo.claimPush("u1", "2026-12-22")).toBe(true);
    expect(await repo.claimPush("u1", "2026-12-22")).toBe(false);
    expect(await repo.claimPush("u1", "2026-12-22")).toBe(false);
    await repo.releasePush("u1", "2026-12-22");
    await repo.setNotificationId("u1", "2026-12-22", "");
    expect(dbQuery.mock.calls[3][0]).toContain("notification_id IS NULL");
    expect(dbQuery.mock.calls[4][1]).toEqual(["u1", "2026-12-22", null]);
  });

  it("marks a pick opened once, and returns null for a pick that isn't there (#1644)", async () => {
    dbQuery
      .mockResolvedValueOnce({ rows: [{ opened_at: "2026-12-23T15:00:00.000Z" }] })
      .mockResolvedValueOnce({ rows: [] });
    expect(await repo.markOpened("u1", "2026-12-23", 2)).toEqual(
      new Date("2026-12-23T15:00:00.000Z"),
    );
    expect(await repo.markOpened("u1", "2026-12-23", 9)).toBeNull();
    expect(dbQuery.mock.calls[0][0]).toContain("COALESCE(opened_at, now())");
    expect(dbQuery.mock.calls[0][1]).toEqual(["u1", "2026-12-23", 2]);
  });

  it("lists due days and days in a range, with no pick query for none", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.listDueDays("u1", new Date())).toEqual([]);
    expect(dbQuery).toHaveBeenCalledTimes(1);
    dbQuery
      .mockResolvedValueOnce({ rows: [day("2026-12-22"), day("2026-12-21")] })
      .mockResolvedValueOnce({ rows: [pickRow("2026-12-21", 1)] });
    const days = await repo.listDays("u1", "2026-12-16", "2026-12-22");
    expect(days.map((d) => d.picks.length)).toEqual([0, 1]);
    expect(dbQuery.mock.calls[2][1]).toEqual(["u1", ["2026-12-22", "2026-12-21"]]);
  });

  it("maps spins in a window", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          release_id: "r1",
          friend_id: 6,
          played_at: "2026-12-22T20:00:00Z",
          medium: "vinyl",
          provenance: "automatic",
        },
      ],
    });
    expect(await repo.listSpinsBetween(6, new Date(), new Date())).toEqual([
      {
        id: 1,
        releaseId: "r1",
        friendId: 6,
        playedAt: new Date("2026-12-22T20:00:00Z"),
        medium: "vinyl",
        provenance: "automatic",
      },
    ]);
  });

  it("saves an outcome, clearing old hits first", async () => {
    clientQuery.mockResolvedValue({ rows: [] });
    const at = new Date("2026-12-22T20:00:00Z");
    const now = new Date();
    await repo.saveOutcome(
      "u1",
      "2026-12-22",
      { vinylSpins: 2, fingerprintedSpins: 1, hits: [{ slot: 2, spinId: 9, at }] },
      now,
    );
    expect(clientQuery.mock.calls[0][1]).toEqual(["u1", "2026-12-22", 2, 1, now]);
    expect(clientQuery.mock.calls[1][0]).toContain("SET hit_at = NULL");
    expect(clientQuery.mock.calls[2][1]).toEqual(["u1", "2026-12-22", [2], [9], [at]]);
  });

  it("reads the text and facts the Ollama engine sends, and nothing for no albums", async () => {
    expect(await repo.listAlbumText([])).toEqual([]);
    expect(dbQuery).not.toHaveBeenCalled();
    dbQuery.mockResolvedValue({ rows: [{ album_id: 4 }] });
    expect(await repo.listAlbumText([4, 5])).toEqual([{ album_id: 4 }]);
    const [sql, values] = dbQuery.mock.calls[0];
    expect(values).toEqual([[4, 5]]);
    // A release id that isn't a Discogs number is never cast.
    expect(sql).toContain("a.release_id ~ '^[1-9][0-9]{0,17}$'");
    expect(sql).toContain("x.status <> 'hidden'");
  });

  it("reads picks for the stats, the first pick date and the vinyl days", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ engine: "random" }] });
    expect(await repo.listStatsPicks("u1", "2026-12-01", "2026-12-22")).toEqual([
      { engine: "random" },
    ]);
    expect(dbQuery.mock.calls[0][1]).toEqual(["u1", "2026-12-01", "2026-12-22"]);
    expect(dbQuery.mock.calls[0][0]).toContain("d.evaluated_at >= d.window_end");

    dbQuery.mockResolvedValueOnce({ rows: [{ pick_date: "2026-12-01", friend_id: 6 }] });
    expect(await repo.firstPickDate("u1")).toEqual({ date: "2026-12-01", friendId: 6 });
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.firstPickDate("u1")).toBeNull();

    dbQuery.mockResolvedValueOnce({ rows: [{ day: "2026-12-02" }, { day: "2026-12-04" }] });
    const from = new Date("2026-11-01T00:00:00Z");
    const to = new Date("2026-12-24T00:00:00Z");
    expect(await repo.listVinylDays(6, from, to, "America/Los_Angeles", 180)).toEqual([
      "2026-12-02",
      "2026-12-04",
    ]);
    expect(dbQuery.mock.calls[3][1]).toEqual([6, from, to, "America/Los_Angeles", 180]);
    expect(dbQuery.mock.calls[3][0]).toContain("medium = 'vinyl'");
  });
});
