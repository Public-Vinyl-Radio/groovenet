import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCounters, apiUsageRepository, type UsageCounters } from "../apiUsageRepository";

const dbQuery = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery,
  withDbTransaction: (fn: (client: { query: typeof clientQuery }) => unknown) =>
    fn({ query: clientQuery }),
}));

const row = (over: Partial<UsageCounters> = {}): UsageCounters => ({
  hour: new Date("2026-12-15T10:20:00Z"),
  provider: "discogs",
  op: "release.get",
  source: "pipeline",
  outcome: "ok",
  count: 1,
  error_count: 0,
  total_ms: 100,
  max_ms: 100,
  tokens_in: 0,
  tokens_out: 0,
  cost_usd: 0,
  min_ratelimit_remaining: null,
  ...over,
});

describe("apiUsageRepository", () => {
  beforeEach(() => vi.resetAllMocks());

  describe("addCounters", () => {
    it("adds counters, keeps the max and takes the lowest known headroom", () => {
      const into = row({ min_ratelimit_remaining: null });
      addCounters(into, row({ max_ms: 300, min_ratelimit_remaining: 40, cost_usd: 0.5 }));
      addCounters(into, row({ min_ratelimit_remaining: 10 }));
      addCounters(into, row({ min_ratelimit_remaining: null }));
      expect(into).toMatchObject({
        count: 4,
        total_ms: 400,
        max_ms: 300,
        cost_usd: 0.5,
        min_ratelimit_remaining: 10,
      });
    });
  });

  describe("addHourly", () => {
    it("does nothing for an empty batch", async () => {
      expect(await apiUsageRepository.addHourly([])).toBe(0);
      expect(clientQuery).not.toHaveBeenCalled();
    });

    it("merges rows that share a key after truncating to the hour, and upserts by adding", async () => {
      const n = await apiUsageRepository.addHourly([
        row({ hour: new Date("2026-12-15T10:05:00Z") }),
        row({ hour: new Date("2026-12-15T10:55:00Z"), count: 2 }),
        row({ outcome: "error" }),
      ]);
      expect(n).toBe(2);
      expect(clientQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = clientQuery.mock.calls[0];
      expect(sql).toContain("count = api_usage_hourly.count + EXCLUDED.count");
      expect(params).toHaveLength(26);
      expect(params[0]).toEqual(new Date("2026-12-15T10:00:00Z"));
      expect(params[5]).toBe(3);
    });

    it("splits a large batch into several statements", async () => {
      const rows = Array.from({ length: 501 }, (_, i) => row({ op: `op-${i}` }));
      await apiUsageRepository.addHourly(rows);
      expect(clientQuery).toHaveBeenCalledTimes(2);
    });
  });

  describe("compactBefore", () => {
    it("returns how many hourly rows were folded", async () => {
      clientQuery.mockResolvedValue({ rows: [{ count: "7" }] });
      const cutoff = new Date("2026-09-16T00:00:00Z");
      expect(await apiUsageRepository.compactBefore(cutoff)).toBe(7);
      expect(clientQuery.mock.calls[0][0]).toContain("DELETE FROM api_usage_hourly");
      expect(clientQuery.mock.calls[0][1]).toEqual([cutoff]);
    });

    it("returns 0 when the result is empty", async () => {
      clientQuery.mockResolvedValue({ rows: [] });
      expect(await apiUsageRepository.compactBefore(new Date())).toBe(0);
    });
  });

  describe("query", () => {
    const dbRow = {
      bucket: new Date("2026-12-15T10:00:00Z"),
      key: "discogs",
      count: "3",
      error_count: "1",
      total_ms: "300",
      max_ms: 150,
      tokens_in: "0",
      tokens_out: "0",
      cost_usd: "0.25",
      min_ratelimit_remaining: 12,
    };
    const params = { from: new Date("2026-12-15T00:00:00Z"), to: new Date("2026-12-16T00:00:00Z") };

    it("reads hourly rows only for hourly granularity", async () => {
      dbQuery.mockResolvedValue({ rows: [dbRow] });
      const rows = await apiUsageRepository.query({
        ...params,
        groupBy: "provider",
        granularity: "hour",
      });
      expect(rows).toEqual([
        {
          bucket: "2026-12-15T10:00:00.000Z",
          key: "discogs",
          count: 3,
          error_count: 1,
          total_ms: 300,
          max_ms: 150,
          tokens_in: 0,
          tokens_out: 0,
          cost_usd: 0.25,
          min_ratelimit_remaining: 12,
        },
      ]);
      const sql = dbQuery.mock.calls[0][0] as string;
      expect(sql).toContain("provider AS key");
      expect(sql).not.toContain("api_usage_daily");
    });

    it("groups AI features under their provider", async () => {
      dbQuery.mockResolvedValue({ rows: [] });
      await apiUsageRepository.query({ ...params, groupBy: "provider_op", granularity: "hour" });
      expect(dbQuery.mock.calls[0][0] as string).toContain("provider || '/' || op AS key");
    });

    it("unions the compacted daily rows for daily granularity", async () => {
      dbQuery.mockResolvedValue({ rows: [] });
      await apiUsageRepository.query({ ...params, groupBy: "op", granularity: "day" });
      const sql = dbQuery.mock.calls[0][0] as string;
      expect(sql).toContain("op AS key");
      expect(sql).toContain("api_usage_daily");
    });
  });
});
