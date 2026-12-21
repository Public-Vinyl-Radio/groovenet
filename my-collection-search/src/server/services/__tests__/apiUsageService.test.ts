import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelemetryEvent } from "@/server/telemetry/outbound";

const repo = vi.hoisted(() => ({
  addHourly: vi.fn(),
  compactBefore: vi.fn(),
  query: vi.fn(),
}));
vi.mock("@/server/repositories/apiUsageRepository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/repositories/apiUsageRepository")>()),
  apiUsageRepository: repo,
}));
const draining = vi.hoisted(() => ({ isDraining: vi.fn(() => false) }));
vi.mock("@/server/services/drainState", () => draining);
const sinks = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock("@/server/telemetry/outbound", () => ({ addTelemetrySink: sinks.add }));

import {
  compactUsage,
  flushUsage,
  ingestUsage,
  pendingUsageKeys,
  readUsage,
  recordUsageEvent,
  startUsageRollup,
} from "../apiUsageService";

const NOW = new Date("2026-12-15T10:20:00Z");
const outbound = (
  over: Partial<Extract<TelemetryEvent, { evt: "outbound" }>> = {},
): TelemetryEvent => ({
  evt: "outbound",
  provider: "discogs",
  op: "release.get",
  source: "web",
  method: "GET",
  host: "api.discogs.com",
  status: 200,
  status_class: "2xx",
  outcome: "ok",
  level: "info",
  ms: 100,
  ...over,
});
const ai: TelemetryEvent = {
  evt: "ai_usage",
  provider: "openai",
  model: "gpt-5",
  op: "enrich.album",
  tokens_in: 1000,
  tokens_out: 200,
  cost_usd: 0.01,
  ms: 800,
  outcome: "ok",
};

async function drain() {
  repo.addHourly.mockResolvedValue(0);
  await flushUsage();
  repo.addHourly.mockReset();
}

describe("apiUsageService", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    draining.isDraining.mockReturnValue(false);
    await drain();
  });

  it("counts a not_found call as a call but not as an error (#1558)", async () => {
    recordUsageEvent(outbound({ status: 404, outcome: "not_found" }), NOW);
    recordUsageEvent(outbound({ status: 500, outcome: "error", level: "error" }), NOW);
    repo.addHourly.mockResolvedValue(2);
    await flushUsage();
    const rows = repo.addHourly.mock.calls[0][0] as { outcome: string; error_count: number }[];
    expect(rows.map((r) => [r.outcome, r.error_count]).sort()).toEqual([
      ["error", 1],
      ["not_found", 0],
    ]);
  });

  it("counts events per key and flushes them as one hourly row", async () => {
    recordUsageEvent(outbound({ ms: 100, ratelimit_remaining: 50 }), NOW);
    recordUsageEvent(
      outbound({ ms: 300, status: 500, outcome: "error", ratelimit_remaining: 20 }),
      NOW,
    );
    recordUsageEvent(outbound({ ms: 200 }), NOW);
    recordUsageEvent(ai, NOW);
    expect(pendingUsageKeys()).toBe(3);

    repo.addHourly.mockResolvedValue(3);
    expect(await flushUsage()).toBe(3);

    const rows = repo.addHourly.mock.calls[0][0];
    expect(rows).toHaveLength(3);
    expect(rows).toContainEqual(
      expect.objectContaining({
        outcome: "ok",
        count: 2,
        total_ms: 300,
        max_ms: 200,
        min_ratelimit_remaining: 50,
      }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({
        outcome: "error",
        count: 1,
        error_count: 1,
        min_ratelimit_remaining: 20,
      }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({
        provider: "openai",
        source: "pipeline",
        tokens_in: 1000,
        tokens_out: 200,
        cost_usd: 0.01,
      }),
    );
    expect(rows[0].hour).toEqual(new Date("2026-12-15T10:00:00Z"));
    expect(pendingUsageKeys()).toBe(0);
  });

  it("flushes nothing when the buffer is empty", async () => {
    expect(await flushUsage()).toBe(0);
    expect(repo.addHourly).not.toHaveBeenCalled();
  });

  it("keeps the counts when the write fails and retries them with the next flush", async () => {
    recordUsageEvent(outbound(), NOW);
    repo.addHourly.mockRejectedValueOnce(new Error("db down"));
    await expect(flushUsage()).rejects.toThrow("db down");
    expect(pendingUsageKeys()).toBe(1);

    recordUsageEvent(outbound(), NOW);
    repo.addHourly.mockResolvedValue(1);
    await flushUsage();
    expect(repo.addHourly.mock.calls.at(-1)?.[0][0]).toMatchObject({ count: 2 });
  });

  it("merges failed rows into ones recorded during the failed flush", async () => {
    recordUsageEvent(outbound(), NOW);
    repo.addHourly.mockImplementationOnce(async () => {
      recordUsageEvent(outbound(), NOW);
      throw new Error("db down");
    });
    await expect(flushUsage()).rejects.toThrow();
    repo.addHourly.mockResolvedValue(1);
    await flushUsage();
    expect(repo.addHourly.mock.calls.at(-1)?.[0][0]).toMatchObject({ count: 2 });
  });

  it("compacts everything older than 90 days at a day boundary", async () => {
    repo.compactBefore.mockResolvedValue(4);
    expect(await compactUsage(NOW)).toBe(4);
    expect(repo.compactBefore).toHaveBeenCalledWith(new Date("2026-09-16T00:00:00Z"));
  });

  it("ingests a worker batch", async () => {
    repo.addHourly.mockResolvedValue(1);
    const n = await ingestUsage([
      {
        hour: "2026-12-15T10:30:00Z",
        provider: "gamdl",
        op: "download",
        source: "pipeline",
        outcome: "ok",
        count: 2,
        error_count: 0,
        total_ms: 10,
        max_ms: 6,
        tokens_in: 0,
        tokens_out: 0,
        cost_usd: 0,
      },
    ]);
    expect(n).toBe(1);
    expect(repo.addHourly.mock.calls[0][0][0]).toMatchObject({
      provider: "gamdl",
      min_ratelimit_remaining: null,
      hour: new Date("2026-12-15T10:30:00Z"),
    });
  });

  describe("readUsage", () => {
    const base = {
      bucket: "2026-12-15T10:00:00.000Z",
      total_ms: 10,
      max_ms: 5,
      tokens_in: 1,
      tokens_out: 2,
      cost_usd: 0.5,
    };

    it("totals the rows and defaults the window to the last day", async () => {
      repo.query.mockResolvedValue([
        { ...base, key: "discogs", count: 2, error_count: 1, min_ratelimit_remaining: 9 },
        {
          ...base,
          key: "openai",
          count: 1,
          error_count: 0,
          max_ms: 8,
          min_ratelimit_remaining: null,
        },
        { ...base, key: "yt", count: 1, error_count: 0, min_ratelimit_remaining: 3 },
      ]);
      const res = await readUsage({ groupBy: "provider", granularity: "hour" }, NOW);
      expect(repo.query).toHaveBeenCalledWith({
        from: new Date("2026-12-14T10:20:00Z"),
        to: NOW,
        groupBy: "provider",
        granularity: "hour",
      });
      expect(res.totals).toEqual({
        count: 4,
        error_count: 1,
        total_ms: 30,
        max_ms: 8,
        tokens_in: 3,
        tokens_out: 6,
        cost_usd: 1.5,
        min_ratelimit_remaining: 3,
      });
      expect(res.rows).toHaveLength(3);
    });

    it("honours explicit from and to and returns zero totals for no rows", async () => {
      repo.query.mockResolvedValue([]);
      const res = await readUsage({
        from: "2026-12-01T00:00:00Z",
        to: "2026-12-02T00:00:00Z",
        groupBy: "op",
        granularity: "day",
      });
      expect(res.from).toBe("2026-12-01T00:00:00.000Z");
      expect(res.totals.count).toBe(0);
      expect(res.totals.min_ratelimit_remaining).toBeNull();
    });
  });

  describe("startUsageRollup", () => {
    afterEach(() => {
      vi.useRealTimers();
      delete (globalThis as { __groovenetUsageRollup?: boolean }).__groovenetUsageRollup;
    });

    it("skips a flush while one is running, and reports non-Error failures", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "log").mockImplementation(() => {});
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(process, "once").mockImplementation(() => process);
      startUsageRollup();
      const sink = sinks.add.mock.calls[0][0] as (e: TelemetryEvent) => void;

      sink(outbound());
      let release: () => void = () => {};
      repo.addHourly.mockImplementation(() => new Promise<number>((r) => (release = () => r(1))));
      await vi.advanceTimersByTimeAsync(60_000);
      sink(outbound({ op: "other" }));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(repo.addHourly).toHaveBeenCalledTimes(1);
      release();
      await vi.advanceTimersByTimeAsync(0);

      repo.addHourly.mockReset();
      repo.addHourly.mockRejectedValue("plain string");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(err).toHaveBeenCalledWith("[usage] flush failed:", "plain string");

      repo.compactBefore.mockResolvedValue(0);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      repo.compactBefore.mockRejectedValue("bad");
      await vi.advanceTimersByTimeAsync(6 * 3_600_000);
      expect(err).toHaveBeenCalledWith("[usage] compaction failed:", "bad");
    });

    it("registers one sink, flushes on a timer and compacts later; a second start is a no-op", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "log").mockImplementation(() => {});
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const onceSpy = vi.spyOn(process, "once").mockImplementation(() => process);
      startUsageRollup();
      startUsageRollup();
      expect(sinks.add).toHaveBeenCalledTimes(1);
      const sink = sinks.add.mock.calls[0][0] as (e: TelemetryEvent) => void;

      sink(outbound());
      repo.addHourly.mockResolvedValue(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(repo.addHourly).toHaveBeenCalledTimes(1);

      sink(outbound());
      repo.addHourly.mockRejectedValue(new Error("db down"));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(err).toHaveBeenCalledWith("[usage] flush failed:", "db down");

      repo.addHourly.mockReset();
      repo.compactBefore.mockResolvedValue(3);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(repo.compactBefore).toHaveBeenCalledTimes(1);

      repo.compactBefore.mockRejectedValue(new Error("nope"));
      await vi.advanceTimersByTimeAsync(6 * 3_600_000);
      expect(err).toHaveBeenCalledWith("[usage] compaction failed:", "nope");

      draining.isDraining.mockReturnValue(true);
      repo.compactBefore.mockClear();
      await vi.advanceTimersByTimeAsync(6 * 3_600_000);
      expect(repo.compactBefore).not.toHaveBeenCalled();

      const handler = onceSpy.mock.calls.find(([name]) => name === "SIGTERM")?.[1] as () => void;
      sink(outbound());
      repo.addHourly.mockResolvedValue(1);
      handler();
      await vi.advanceTimersByTimeAsync(0);
      expect(repo.addHourly).toHaveBeenCalled();
    });
  });
});

describe("usage buffer across bundles (#1532)", () => {
  it("shares one buffer between two copies of the module", async () => {
    vi.resetModules();
    const a = await import("../apiUsageService");
    vi.resetModules();
    const b = await import("../apiUsageService");
    expect(a).not.toBe(b);
    const before = b.pendingUsageKeys();
    a.recordUsageEvent({
      evt: "outbound",
      provider: "shared-test",
      op: "x",
      source: "web",
      method: "GET",
      host: "h",
      status: 200,
      status_class: "2xx",
      outcome: "ok",
      level: "info",
      ms: 1,
    });
    expect(b.pendingUsageKeys()).toBe(before + 1);
  });
});
