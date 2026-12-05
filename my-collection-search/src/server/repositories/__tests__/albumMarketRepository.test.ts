import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery,
  withDbTransaction: (fn: (client: { query: typeof clientQuery }) => unknown) =>
    fn({ query: clientQuery }),
}));

import {
  FAILURE_RETRY_HOURS,
  REFRESH_CLAIM_MINUTES,
  SNAPSHOT_KEEP,
  SNAPSHOT_MAX_AGE_DAYS,
  albumMarketRepository as repo,
  type MarketSummaryInput,
  type SnapshotInput,
} from "../albumMarketRepository";

beforeEach(() => vi.resetAllMocks());

const snapshot = (release_id: string, over: Partial<SnapshotInput> = {}): SnapshotInput => ({
  release_id,
  master_id: "5",
  num_for_sale: 2,
  lowest_price: 9.5,
  currency: "USD",
  suggested_prices: null,
  year: 2020,
  label: "L",
  country: "US",
  format: "LP",
  ...over,
});

const summary: MarketSummaryInput = {
  master_id: "5",
  this_num_for_sale: 2,
  this_lowest_price: 9.5,
  this_currency: "USD",
  suggested_vg_plus: 12,
  suggested_currency: "USD",
  other: {
    release_id: "9",
    year: 2023,
    label: "Re",
    country: "UK",
    format: "LP",
    num_for_sale: 1,
    lowest_price: 7,
    currency: "USD",
  },
  repress_available: true,
  deal: true,
  pressings_checked: 2,
};

describe("AlbumMarketRepository (#1396)", () => {
  it("reads a wanted album's target with its master, or null", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ release_id: "1", friend_id: 2, master_id: "5" }] });
    expect(await repo.getWantedTarget("1", 2)).toEqual({
      release_id: "1",
      friend_id: 2,
      master_id: "5",
    });
    expect(dbQuery.mock.calls[0][0]).toContain("a.ownership = 'wanted'");
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.getWantedTarget("1", 9)).toBeNull();
  });

  it("lists due albums for libraries with the setting on", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ release_id: "1", friend_id: 2, master_id: null }] });
    expect(await repo.listDue(7, 25)).toHaveLength(1);
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("s.track_market");
    expect(sql).toContain("a.ownership = 'wanted'");
    expect(params).toEqual([7, FAILURE_RETRY_HOURS, REFRESH_CLAIM_MINUTES, 25]);
  });

  it("claims an album, and says whether it got the claim", async () => {
    dbQuery.mockResolvedValueOnce({ rowCount: 1 });
    expect(await repo.claimRefresh("1", 2)).toBe(true);
    dbQuery.mockResolvedValueOnce({ rowCount: 0 });
    expect(await repo.claimRefresh("1", 2)).toBe(false);
    dbQuery.mockResolvedValueOnce({ rowCount: null });
    expect(await repo.claimRefresh("1", 2)).toBe(false);
    expect(dbQuery.mock.calls[0][1]).toEqual(["1", 2, REFRESH_CLAIM_MINUTES]);
  });

  it("releases a claim, or records a failure with a bounded message", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    await repo.releaseClaim("1", 2);
    expect(dbQuery.mock.calls[0][1]).toEqual(["1", 2]);
    await repo.markFailed("1", 2, "x".repeat(800));
    expect(dbQuery.mock.calls[1][1][2]).toHaveLength(500);
    expect(dbQuery.mock.calls[1][0]).toContain("failed_at = now()");
  });

  it("saves a run in one transaction: snapshots, the summary, then retention", async () => {
    clientQuery.mockResolvedValue({ rows: [] });
    await repo.saveRun(
      "1",
      2,
      [
        snapshot("1", { suggested_prices: { "Mint (M)": { value: 30, currency: "USD" } } }),
        snapshot("9", { lowest_price: null, currency: null }),
      ],
      summary,
    );
    const calls = clientQuery.mock.calls;
    expect(calls).toHaveLength(4);
    expect(calls[0][0]).toContain("INSERT INTO release_market_snapshots");
    expect(calls[0][1][5]).toBe(JSON.stringify({ "Mint (M)": { value: 30, currency: "USD" } }));
    expect(calls[1][1][5]).toBeNull();
    expect(calls[1][1][3]).toBeNull();
    expect(calls[2][0]).toContain("INSERT INTO album_market");
    expect(calls[2][1].slice(0, 3)).toEqual(["1", 2, "5"]);
    expect(calls[2][1][8]).toBe("9");
    expect(calls[3][0]).toContain("DELETE FROM release_market_snapshots");
    expect(calls[3][1]).toEqual([["1", "9"], SNAPSHOT_KEEP, SNAPSHOT_MAX_AGE_DAYS]);
  });

  it("writes an empty 'other' as nulls, and prunes nothing when no snapshot was taken", async () => {
    clientQuery.mockResolvedValue({ rows: [] });
    await repo.saveRun("1", 2, [], { ...summary, other: null });
    expect(clientQuery).toHaveBeenCalledTimes(1);
    expect(clientQuery.mock.calls[0][1].slice(8, 16)).toEqual(Array(8).fill(null));
  });

  it("reads a summary with prices as numbers and its other pressing", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          release_id: "1",
          friend_id: 2,
          master_id: "5",
          this_num_for_sale: 2,
          this_lowest_price: "9.50",
          this_currency: "USD",
          suggested_vg_plus: "12.00",
          suggested_currency: "USD",
          other_release_id: "9",
          other_year: 2023,
          other_label: "Re",
          other_country: "UK",
          other_format: "LP",
          other_num_for_sale: null,
          other_lowest_price: "7.00",
          other_currency: "USD",
          repress_available: true,
          deal: false,
          pressings_checked: 2,
          checked_at: new Date("2026-12-01T00:00:00Z"),
          refreshing_at: null,
          last_error: null,
          refreshing: false,
        },
      ],
    });
    const row = await repo.getSummary("1", 2);
    expect(row).toMatchObject({
      this_lowest_price: 9.5,
      suggested_vg_plus: 12,
      other: { release_id: "9", lowest_price: 7, num_for_sale: 0 },
    });
  });

  it("reads a summary with no other pressing and no prices", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          release_id: "1",
          friend_id: 2,
          master_id: null,
          this_num_for_sale: null,
          this_lowest_price: null,
          this_currency: null,
          suggested_vg_plus: null,
          suggested_currency: null,
          other_release_id: null,
          repress_available: false,
          deal: false,
          pressings_checked: 0,
          checked_at: null,
          last_error: null,
          refreshing: true,
        },
      ],
    });
    expect(await repo.getSummary("1", 2)).toMatchObject({
      this_lowest_price: null,
      other: null,
      refreshing: true,
    });
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.getSummary("1", 3)).toBeNull();
  });

  it("reads an album's ownership", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ ownership: "wanted" }] });
    expect(await repo.getOwnership("1", 2)).toBe("wanted");
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.getOwnership("1", 3)).toBeNull();
  });

  it("reads list summaries in one query, none for no albums", async () => {
    expect(await repo.getSummaries([])).toEqual(new Map());
    expect(dbQuery).not.toHaveBeenCalled();
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          release_id: "1",
          friend_id: 2,
          this_lowest_price: "4.00",
          other_release_id: null,
          repress_available: false,
          deal: false,
          pressings_checked: 1,
          checked_at: new Date(),
          refreshing: false,
        },
      ],
    });
    const found = await repo.getSummaries([
      { release_id: "1", friend_id: 2 },
      { release_id: "3", friend_id: 2 },
    ]);
    expect([...found.keys()]).toEqual(["1:2"]);
    expect(dbQuery.mock.calls[0][0]).toContain("s.track_market");
    expect(dbQuery.mock.calls[0][1]).toEqual([
      ["1", "3"],
      [2, 2],
    ]);
  });

  it("lists a release's snapshots, newest first, prices as numbers", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ id: "7", release_id: "1", lowest_price: "3.25", master_id: "5" }],
    });
    expect(await repo.listSnapshots("1")).toEqual([
      { id: "7", release_id: "1", lowest_price: 3.25, master_id: "5" },
    ]);
    dbQuery.mockResolvedValueOnce({
      rows: [{ id: "8", release_id: "1", lowest_price: null, master_id: null }],
    });
    expect((await repo.listSnapshots("1"))[0].lowest_price).toBeNull();
  });
});
