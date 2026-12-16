import { afterEach, describe, expect, it, vi } from "vitest";

const loadConfig = vi.hoisted(() => vi.fn());
const GroovenetClientMock = vi.hoisted(() => vi.fn());
vi.mock("@groovenet/client", () => ({ loadConfig, GroovenetClient: GroovenetClientMock }));

import { Command } from "commander";
import type { UsageResponse, UsageRow } from "@groovenet/client";
import { addUsageCommand, formatUsage, parseSince, runUsage, sumByKey } from "./usage.js";

const row = (patch: Partial<UsageRow>): UsageRow => ({
  bucket: "2026-12-16T00:00:00.000Z",
  key: "discogs",
  count: 10,
  error_count: 1,
  total_ms: 1000,
  max_ms: 300,
  tokens_in: 0,
  tokens_out: 0,
  cost_usd: 0,
  min_ratelimit_remaining: null,
  ...patch,
});

function response(rows: UsageRow[], groupBy: UsageResponse["group_by"] = "provider") {
  return {
    from: "2026-12-15T00:00:00.000Z",
    to: "2026-12-16T00:00:00.000Z",
    group_by: groupBy,
    granularity: "hour",
    totals: {} as UsageResponse["totals"],
    rows,
  } as UsageResponse;
}

const io = () => ({ log: vi.fn(), write: vi.fn() });
const text = (lines: string[]) => lines.join("\n");

const ai = [
  row({
    key: "openai",
    count: 4,
    error_count: 0,
    total_ms: 800,
    tokens_in: 1000,
    tokens_out: 200,
    cost_usd: 0.0123,
  }),
  row({ key: "ollama", count: 2, error_count: 0, total_ms: 400, tokens_in: 500, tokens_out: 50 }),
  row({ key: "discogs" }),
];

describe("parseSince()", () => {
  it("reads hours and days", () => {
    expect(parseSince("24h")).toBe(24 * 3_600_000);
    expect(parseSince("30d")).toBe(30 * 86_400_000);
  });
  it.each(["", "7", "0d", "d", "1w", "-3h"])("rejects %j", (value) => {
    expect(() => parseSince(value)).toThrow(/expected a window/);
  });
});

describe("sumByKey()", () => {
  it("adds buckets per key and puts the busiest first", () => {
    const lines = sumByKey([
      row({ key: "a", count: 1 }),
      row({ key: "b", count: 5 }),
      row({ key: "a", count: 3, bucket: "2026-12-16T01:00:00.000Z" }),
      row({ key: "c", count: 4 }),
    ]);
    expect(lines.map((l) => [l.key, l.count])).toEqual([
      ["b", 5],
      ["a", 4],
      ["c", 4],
    ]);
  });
});

describe("formatUsage()", () => {
  it("renders calls, error rate, average latency and a total", () => {
    const out = text(
      formatUsage(
        response([row({}), row({ key: "apple", count: 30, error_count: 0, total_ms: 3000 })]),
      ),
    );
    expect(out).toContain("provider");
    expect(out).toMatch(/discogs\s+10\s+10\.0%\s+100 ms/);
    expect(out).toMatch(/apple\s+30\s+0\.0%\s+100 ms/);
    expect(out).toMatch(/total\s+40\s+2\.5%/);
  });

  it("says so when nothing was recorded", () => {
    expect(text(formatUsage(response([])))).toContain("No API usage");
    expect(text(formatUsage(response([row({ count: 0 })])))).toContain("No API usage");
  });

  it("--ai keeps only model calls and shows tokens and cost", () => {
    const out = text(formatUsage(response(ai), { ai: true }));
    expect(out).not.toContain("discogs");
    expect(out).toMatch(/openai\s+4\s+0\.0%\s+200 ms\s+1000\s+200\s+\$0\.0123/);
    expect(out).toMatch(/ollama\s+2\s+0\.0%\s+200 ms\s+500\s+50\s+—/);
    expect(out).toMatch(/total\s+6\s+[\s\S]*1500\s+250\s+\$0\.0123/);
  });

  it("formats costs of a dollar or more with cents", () => {
    const out = text(
      formatUsage(response([row({ key: "openai", tokens_in: 1, cost_usd: 12.345 })]), { ai: true }),
    );
    expect(out).toContain("$12.35");
  });

  it("--ai says so when there is none", () => {
    expect(text(formatUsage(response([row({})]), { ai: true }))).toContain("No AI usage");
  });
});

describe("runUsage()", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");

  it("defaults to 24h by provider, hourly", async () => {
    const client = { getApiUsage: vi.fn().mockResolvedValue(response([row({})])) };
    const out = io();
    expect(await runUsage(client, {}, out, now)).toBe(0);
    expect(client.getApiUsage).toHaveBeenCalledWith({
      from: "2026-12-15T12:00:00.000Z",
      to: "2026-12-16T12:00:00.000Z",
      groupBy: "provider",
      granularity: "hour",
    });
    expect(out.log).toHaveBeenCalled();
  });

  it("--since 30d --by op asks for daily rows", async () => {
    const client = { getApiUsage: vi.fn().mockResolvedValue(response([], "op")) };
    await runUsage(client, { since: "30d", by: "op" }, io(), now);
    expect(client.getApiUsage).toHaveBeenCalledWith({
      from: "2026-11-16T12:00:00.000Z",
      to: "2026-12-16T12:00:00.000Z",
      groupBy: "op",
      granularity: "day",
    });
  });

  it("--json prints the raw response", async () => {
    const result = response([row({})]);
    const client = { getApiUsage: vi.fn().mockResolvedValue(result) };
    const out = io();
    await runUsage(client, { json: true }, out, now);
    expect(JSON.parse(out.write.mock.calls[0][0])).toEqual(result);
    expect(out.log).not.toHaveBeenCalled();
  });

  it("rejects a bad window before any request", async () => {
    const client = { getApiUsage: vi.fn() };
    await expect(runUsage(client, { since: "soon" }, io(), now)).rejects.toThrow();
    expect(client.getApiUsage).not.toHaveBeenCalled();
  });

  it("uses the wall clock and console by default", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const client = { getApiUsage: vi.fn().mockResolvedValue(response([])) };
    await runUsage(client);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("usage command", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  function setup(getApiUsage: () => Promise<UsageResponse>) {
    loadConfig.mockReturnValue({ apiBase: "http://x/api" });
    GroovenetClientMock.mockImplementation(function () {
      return { getApiUsage };
    });
    const program = new Command().exitOverride().configureOutput({ writeErr: () => {} });
    addUsageCommand(program);
    return program;
  }

  it("passes the flags through", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const get = vi.fn().mockResolvedValue(response([row({})], "op"));
    await setup(get).parseAsync(["node", "x", "usage", "--since", "7d", "--by", "op", "--ai"]);
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({ groupBy: "op", granularity: "day" }),
    );
    expect(process.exitCode).toBe(0);
  });

  it("rejects an unknown --by", async () => {
    const program = setup(vi.fn());
    await expect(program.parseAsync(["node", "x", "usage", "--by", "colour"])).rejects.toThrow(
      /expected one of/,
    );
  });

  it("prints a failure and exits 1", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      setup(() => Promise.reject(new Error("boom"))).parseAsync(["node", "x", "usage"]),
    ).rejects.toThrow("exit");
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("prints a non-Error failure too", async () => {
    vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await expect(
      setup(() => Promise.reject("plain")).parseAsync(["node", "x", "usage"]),
    ).rejects.toThrow("exit");
    expect(err.mock.calls.flat().join(" ")).toContain("plain");
  });
});
