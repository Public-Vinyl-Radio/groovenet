import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery,
  withDbTransaction: (fn: (client: { query: typeof clientQuery }) => unknown) =>
    fn({ query: clientQuery }),
}));

import {
  BANDCAMP_CLAIM_MINUTES,
  BANDCAMP_FAILURE_RETRY_HOURS,
  albumBandcampRepository as repo,
  type BandcampResult,
} from "../albumBandcampRepository";

beforeEach(() => vi.resetAllMocks());

const result = (over: Partial<BandcampResult> = {}): BandcampResult => ({
  status: "matched",
  confirmed: false,
  url: "https://a.bandcamp.com/album/x",
  title: "X",
  artist: "A",
  label: "L",
  packages_known: true,
  vinyl: [
    {
      title: "Black",
      format: "Vinyl LP",
      price: 20,
      currency: "USD",
      sold_out: false,
      quantity: 4,
    },
    { title: "Red", format: "Vinyl LP", price: 25, currency: "USD", sold_out: true, quantity: 0 },
  ],
  digital: { available: true, price: 7, currency: "USD", free: false },
  ...over,
});

describe("AlbumBandcampRepository (#1397)", () => {
  it("reads the wanted album's artist, title, tracks and confirmed page", async () => {
    const row = {
      release_id: "1",
      friend_id: 2,
      title: "T",
      artist: "A",
      credits: ["A"],
      tracks: ["a"],
      confirmed_url: null,
    };
    dbQuery.mockResolvedValueOnce({ rows: [row] });
    expect(await repo.getTarget("1", 2)).toEqual(row);
    expect(dbQuery.mock.calls[0][0]).toContain("a.ownership = 'wanted'");
    expect(dbQuery.mock.calls[0][0]).toContain("album_artists");
    expect(dbQuery.mock.calls[0][0]).toContain("NOT is_placeholder");
    expect(dbQuery.mock.calls[0][1]).toEqual(["1", 2]);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.getTarget("9", 2)).toBeNull();
  });

  it("lists due albums of libraries with the lookup on, failures and running ones waiting", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ release_id: "1", friend_id: 2 }] });
    expect(await repo.listDue(7, 10)).toEqual([{ release_id: "1", friend_id: 2 }]);
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("s.bandcamp_lookup");
    expect(sql).toContain("a.ownership = 'wanted'");
    expect(params).toEqual([7, BANDCAMP_FAILURE_RETRY_HOURS, BANDCAMP_CLAIM_MINUTES, 10]);
  });

  it("claims an album only when no live run holds it", async () => {
    dbQuery.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 0 });
    expect(await repo.claimRefresh("1", 2)).toBe(true);
    expect(await repo.claimRefresh("1", 2)).toBe(false);
    expect(dbQuery.mock.calls[0][1]).toEqual(["1", 2, BANDCAMP_CLAIM_MINUTES]);
    dbQuery.mockResolvedValueOnce({});
    expect(await repo.claimRefresh("1", 2)).toBe(false);
  });

  it("remembers a failure, cut to 500 characters, and can release a claim", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    await repo.markFailed("1", 2, "x".repeat(900));
    expect(dbQuery.mock.calls[0][1][2]).toHaveLength(500);
    expect(dbQuery.mock.calls[0][0]).toContain("failed_at = now()");
    await repo.releaseClaim("1", 2);
    expect(dbQuery.mock.calls[1][0]).toContain("refreshing_at = NULL");
  });

  it("saves a result, with whether any LP is in stock, clearing a failure", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    await repo.saveResult("1", 2, result());
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("failed_at = NULL");
    expect(params.slice(0, 5)).toEqual([
      "1",
      2,
      "matched",
      false,
      "https://a.bandcamp.com/album/x",
    ]);
    expect(JSON.parse(params[9])).toHaveLength(2);
    expect(JSON.parse(params[10])).toMatchObject({ price: 7 });
    expect(params[11]).toBe(true);

    await repo.saveResult(
      "1",
      2,
      result({ vinyl: [{ ...result().vinyl[1] }], digital: null, status: "none", url: null }),
    );
    expect(dbQuery.mock.calls[1][1][10]).toBeNull();
    expect(dbQuery.mock.calls[1][1][11]).toBe(false);
  });

  it("reads the stored row, with whether a run is live and whether the last one failed", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          release_id: "1",
          friend_id: 2,
          status: "matched",
          failed_at: new Date(),
          refreshing: true,
        },
      ],
    });
    expect(await repo.getRow("1", 2)).toMatchObject({
      status: "matched",
      failed: true,
      refreshing: true,
    });
    expect(dbQuery.mock.calls[0][1]).toEqual(["1", 2, BANDCAMP_CLAIM_MINUTES]);
    dbQuery.mockResolvedValueOnce({
      rows: [{ release_id: "1", friend_id: 2, status: "none", failed_at: null, refreshing: false }],
    });
    expect(await repo.getRow("1", 2)).toMatchObject({ failed: false });
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.getRow("1", 2)).toBeNull();
  });

  it("lists the rejected URLs as a set", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ url: "a" }, { url: "b" }] });
    expect(await repo.listRejected("1", 2)).toEqual(new Set(["a", "b"]));
  });

  it("confirms only a possible or matched result", async () => {
    dbQuery.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 0 });
    expect(await repo.confirm("1", 2)).toBe(true);
    expect(await repo.confirm("1", 2)).toBe(false);
    expect(dbQuery.mock.calls[0][0]).toContain("status IN ('possible', 'matched')");
    dbQuery.mockResolvedValueOnce({});
    expect(await repo.confirm("1", 2)).toBe(false);
  });

  it("rejects: the URL goes on the list in canonical form and the result is cleared", async () => {
    clientQuery
      .mockResolvedValueOnce({ rows: [{ url: "https://A.bandcamp.com/album/x/?q=1" }] })
      .mockResolvedValue({ rows: [] });
    expect(await repo.reject("1", 2)).toBe(true);
    expect(clientQuery.mock.calls[1][0]).toContain("INSERT INTO album_bandcamp_rejections");
    expect(clientQuery.mock.calls[1][1]).toEqual(["1", 2, "a.bandcamp.com/album/x"]);
    expect(clientQuery.mock.calls[2][0]).toContain("status = 'none'");
  });

  it("has nothing to reject without a match", async () => {
    clientQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.reject("1", 2)).toBe(false);
    expect(clientQuery).toHaveBeenCalledTimes(1);
  });

  it("finds the albums with the badge, keyed by release and library", async () => {
    expect(await repo.getBadges([])).toEqual(new Set());
    expect(dbQuery).not.toHaveBeenCalled();
    dbQuery.mockResolvedValueOnce({ rows: [{ release_id: "1", friend_id: 2 }] });
    expect(
      await repo.getBadges([
        { release_id: "1", friend_id: 2 },
        { release_id: "3", friend_id: 2 },
      ]),
    ).toEqual(new Set(["1:2"]));
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("b.status = 'matched' AND b.vinyl_in_stock AND b.failed_at IS NULL");
    expect(sql).toContain("s.bandcamp_lookup");
    expect(params).toEqual([
      ["1", "3"],
      [2, 2],
    ]);
  });
});
