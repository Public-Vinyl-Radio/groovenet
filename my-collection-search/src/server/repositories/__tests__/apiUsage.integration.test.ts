/**
 * The usage rollup against a real Postgres (#1519): two simulated processes
 * flushing the same keys sum, compaction folds old hours into days and a second
 * pass changes nothing, and the read spans the hourly/daily line.
 * Run with `just db-test apiUsage`; CI runs it too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { apiUsageRepository, type UsageCounters } from "../apiUsageRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

// A provider name no real call uses, so a shared database is safe.
const PROVIDER = "usage1519-test";

const counters = (over: Partial<UsageCounters>): UsageCounters => ({
  hour: new Date("2026-12-15T10:00:00Z"),
  provider: PROVIDER,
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

async function cleanup() {
  await dbQuery("DELETE FROM api_usage_hourly WHERE provider = $1", [PROVIDER]);
  await dbQuery("DELETE FROM api_usage_daily WHERE provider = $1", [PROVIDER]);
}

beforeAll(cleanup);
afterAll(async () => {
  if (!enabled) return;
  await cleanup();
  await dbPool.end();
});

describe("api usage rollup", () => {
  dbTest("sums concurrent flushes of the same keys", async () => {
    const flush = (n: number) =>
      apiUsageRepository.addHourly(
        Array.from({ length: n }, () =>
          counters({
            count: 3,
            error_count: 1,
            total_ms: 300,
            max_ms: 150,
            tokens_in: 10,
            tokens_out: 5,
            cost_usd: 0.25,
            min_ratelimit_remaining: 20,
          }),
        ),
      );
    // Two "colours", each flushing repeatedly at the same time.
    await Promise.all([flush(2), flush(1), flush(3), flush(1)]);
    await apiUsageRepository.addHourly([
      counters({ count: 1, max_ms: 900, min_ratelimit_remaining: 7 }),
    ]);

    const { rows } = await dbQuery(
      "SELECT * FROM api_usage_hourly WHERE provider = $1 AND hour = $2",
      [PROVIDER, "2026-12-15T10:00:00Z"],
    );
    expect(rows).toHaveLength(1);
    // Seven rows of 3 across the four flushes, plus the extra one.
    expect(Number(rows[0].count)).toBe(22);
    expect(Number(rows[0].error_count)).toBe(7);
    expect(Number(rows[0].total_ms)).toBe(7 * 300 + 100);
    expect(rows[0].max_ms).toBe(900);
    expect(Number(rows[0].tokens_in)).toBe(70);
    expect(Number(rows[0].cost_usd)).toBe(1.75);
    expect(rows[0].min_ratelimit_remaining).toBe(7);
  });

  dbTest("compaction folds old hours into days and is idempotent", async () => {
    await cleanup();
    await apiUsageRepository.addHourly([
      counters({ hour: new Date("2026-08-01T01:00:00Z"), count: 2, max_ms: 50, cost_usd: 1 }),
      counters({ hour: new Date("2026-08-01T22:00:00Z"), count: 3, max_ms: 80, cost_usd: 2 }),
      counters({ hour: new Date("2026-12-15T10:00:00Z"), count: 5 }),
    ]);
    const cutoff = new Date("2026-09-16T00:00:00Z");

    expect(await apiUsageRepository.compactBefore(cutoff)).toBe(2);
    expect(await apiUsageRepository.compactBefore(cutoff)).toBe(0);

    const daily = await dbQuery("SELECT * FROM api_usage_daily WHERE provider = $1", [PROVIDER]);
    expect(daily.rows).toHaveLength(1);
    expect(Number(daily.rows[0].count)).toBe(5);
    expect(daily.rows[0].max_ms).toBe(80);
    expect(Number(daily.rows[0].cost_usd)).toBe(3);
    const hourly = await dbQuery(
      "SELECT count(*)::int AS n FROM api_usage_hourly WHERE provider = $1",
      [PROVIDER],
    );
    expect(hourly.rows[0].n).toBe(1);
  });

  dbTest("compacting again after more old rows arrive adds to the day", async () => {
    await apiUsageRepository.addHourly([
      counters({ hour: new Date("2026-08-01T12:00:00Z"), count: 4 }),
    ]);
    await apiUsageRepository.compactBefore(new Date("2026-09-16T00:00:00Z"));
    const daily = await dbQuery("SELECT count FROM api_usage_daily WHERE provider = $1", [
      PROVIDER,
    ]);
    expect(Number(daily.rows[0].count)).toBe(9);
  });

  dbTest("groups by provider and op, hourly and daily, across the compaction line", async () => {
    await apiUsageRepository.addHourly([
      counters({ hour: new Date("2026-12-15T10:00:00Z"), op: "search", count: 2 }),
      counters({ hour: new Date("2026-12-15T15:00:00Z"), op: "search", count: 1 }),
    ]);
    const window = { from: new Date("2026-07-01T00:00:00Z"), to: new Date("2026-12-16T00:00:00Z") };

    const byProvider = await apiUsageRepository.query({
      ...window,
      groupBy: "provider",
      granularity: "day",
    });
    const mine = byProvider.filter((r) => r.key === PROVIDER);
    expect(mine.map((r) => [r.bucket.slice(0, 10), r.count])).toEqual([
      ["2026-08-01", 9],
      ["2026-12-15", 8],
    ]);

    const byOp = await apiUsageRepository.query({
      from: new Date("2026-12-15T00:00:00Z"),
      to: new Date("2026-12-16T00:00:00Z"),
      groupBy: "op",
      granularity: "hour",
    });
    expect(byOp.filter((r) => r.key === "search").map((r) => [r.bucket, r.count])).toEqual([
      ["2026-12-15T10:00:00.000Z", 2],
      ["2026-12-15T15:00:00.000Z", 1],
    ]);
  });
});
