import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addTelemetrySink,
  costUsd,
  outboundFetch,
  outcomeFor,
  recordAiUsage,
  statusClass,
  type TelemetryEvent,
} from "../outbound";

const res = (status: number, headers: Record<string, string> = {}) =>
  new Response("{}", { status, headers });

describe("outbound telemetry", () => {
  let lines: Record<string, unknown>[];
  beforeEach(() => {
    lines = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      lines.push(JSON.parse(line));
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("logs one ok line with labels, host only and rate-limit headroom", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(res(200, { "x-discogs-ratelimit-remaining": "57" }));
    const r = await outboundFetch(
      { provider: "discogs", op: "release.get" },
      "https://api.discogs.com/releases/1?token=SECRET",
      { method: "post", headers: { Authorization: "Discogs token=SECRET" } },
      fetchImpl,
    );
    expect(r.status).toBe(200);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      evt: "outbound",
      provider: "discogs",
      op: "release.get",
      source: "pipeline",
      method: "POST",
      host: "api.discogs.com",
      status: 200,
      status_class: "2xx",
      outcome: "ok",
      ratelimit_remaining: 57,
    });
    expect(typeof lines[0].ms).toBe("number");
    expect(JSON.stringify(lines)).not.toContain("SECRET");
  });

  it("takes source from the calling request", async () => {
    const request = new Request("http://x", { headers: { "x-groovenet-client": "cli" } });
    await outboundFetch(
      { provider: "p", op: "o", request },
      "https://a.test/",
      undefined,
      async () => res(200),
    );
    expect(lines[0].source).toBe("cli");
  });

  it("marks 429 rate_limited, 5xx error and omits a bad headroom", async () => {
    await outboundFetch(
      { provider: "p", op: "o" },
      new URL("https://a.test/"),
      undefined,
      async () => res(429, { "x-discogs-ratelimit-remaining": "abc" }),
    );
    await outboundFetch(
      { provider: "p", op: "o" },
      new Request("https://a.test/"),
      undefined,
      async () => res(503),
    );
    expect(lines[0]).toMatchObject({ outcome: "rate_limited", status_class: "4xx", method: "GET" });
    expect(lines[0]).not.toHaveProperty("ratelimit_remaining");
    expect(lines[1]).toMatchObject({ outcome: "error", status_class: "5xx" });
  });

  it("records timeouts and network errors, then rethrows", async () => {
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    await expect(
      outboundFetch({ provider: "p", op: "o" }, "https://a.test/", undefined, async () => {
        throw abort;
      }),
    ).rejects.toBe(abort);
    await expect(
      outboundFetch({ provider: "p", op: "o" }, "not a url", undefined, async () => {
        throw new Error("down");
      }),
    ).rejects.toThrow("down");
    expect(lines[0]).toMatchObject({ outcome: "timeout", status: 0, status_class: "none" });
    expect(lines[1]).toMatchObject({ outcome: "error", host: "unknown" });
  });

  it("uses the real fetch by default", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(res(200));
    await outboundFetch({ provider: "p", op: "o" }, "https://a.test/");
    expect(spy).toHaveBeenCalled();
  });

  it("feeds sinks, survives a throwing sink and removes sinks", async () => {
    const seen: TelemetryEvent[] = [];
    const removeBad = addTelemetrySink(() => {
      throw new Error("sink down");
    });
    const removeGood = addTelemetrySink((e) => seen.push(e));
    await expect(
      outboundFetch({ provider: "p", op: "o" }, "https://a.test/", undefined, async () => res(200)),
    ).resolves.toBeInstanceOf(Response);
    expect(seen).toHaveLength(1);
    removeBad();
    removeGood();
    recordAiUsage({
      provider: "ollama",
      model: "m",
      op: "o",
      tokensIn: 1,
      tokensOut: 1,
      ms: 1,
      outcome: "ok",
    });
    expect(seen).toHaveLength(1);
  });

  it("keeps working when stdout logging throws", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {
      throw new Error("EPIPE");
    });
    await expect(
      outboundFetch({ provider: "p", op: "o" }, "https://a.test/", undefined, async () => res(200)),
    ).resolves.toBeInstanceOf(Response);
  });

  it("classifies statuses", () => {
    expect(statusClass(404)).toBe("4xx");
    expect(statusClass(0)).toBe("none");
    expect(outcomeFor(302)).toBe("ok");
    expect(outcomeFor(199)).toBe("error");
  });
});

describe("expected statuses (#1558)", () => {
  let lines: Record<string, unknown>[];
  beforeEach(() => {
    lines = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      lines.push(JSON.parse(line));
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const meta = { provider: "discogs", op: "marketplace.stats", expectedStatuses: [404] };
  const call = (m: Parameters<typeof outboundFetch>[0], status: number) =>
    outboundFetch(m, "https://api.discogs.com/x", undefined, async () => res(status));

  it("records an expected 404 as not_found at info level", async () => {
    await call(meta, 404);
    expect(lines[0]).toMatchObject({ outcome: "not_found", status: 404, level: "info" });
  });

  it("still records an unexpected 404 as an error", async () => {
    await call({ provider: "discogs", op: "release.get" }, 404);
    await call({ ...meta, expectedStatuses: [410] }, 404);
    expect(lines.map((l) => [l.outcome, l.level])).toEqual([
      ["error", "error"],
      ["error", "error"],
    ]);
  });

  it("keeps 429 as rate_limited even when listed, and 5xx as error", async () => {
    await call({ ...meta, expectedStatuses: [404, 429] }, 429);
    await call(meta, 503);
    expect(lines.map((l) => [l.outcome, l.level])).toEqual([
      ["rate_limited", "warn"],
      ["error", "error"],
    ]);
  });

  it("never turns a success into not_found", async () => {
    await call({ ...meta, expectedStatuses: [200, 404] }, 200);
    expect(lines[0]).toMatchObject({ outcome: "ok", level: "info" });
    expect(outcomeFor(404, [404])).toBe("not_found");
    expect(outcomeFor(404)).toBe("error");
  });

  it("logs a network failure at error level", async () => {
    await expect(
      outboundFetch(meta, "https://api.discogs.com/x", undefined, async () => {
        throw new TypeError("fetch failed");
      }),
    ).rejects.toThrow();
    expect(lines[0]).toMatchObject({ outcome: "error", level: "error" });
  });
});

describe("AI usage", () => {
  let lines: Record<string, unknown>[];
  beforeEach(() => {
    lines = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      lines.push(JSON.parse(line));
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("logs tokens and a cost from the dated price table", () => {
    recordAiUsage({
      provider: "openai",
      model: "gpt-4.1-mini",
      op: "enrich.album",
      tokensIn: 1_000_000,
      tokensOut: 500_000,
      ms: 12,
      outcome: "ok",
    });
    expect(lines[0]).toMatchObject({
      evt: "ai_usage",
      model: "gpt-4.1-mini",
      op: "enrich.album",
      tokens_in: 1_000_000,
      tokens_out: 500_000,
      cost_usd: 1.2,
      outcome: "ok",
    });
  });

  it("clamps bad token counts", () => {
    recordAiUsage({
      provider: "openai",
      model: "gpt-4.1-mini",
      op: "o",
      tokensIn: NaN,
      tokensOut: -5,
      ms: 1,
      outcome: "error",
    });
    expect(lines[0]).toMatchObject({ tokens_in: 0, tokens_out: 0, cost_usd: 0 });
  });

  it("prices by date, and costs nothing for Ollama or unknown models", () => {
    vi.stubEnv(
      "AI_PRICES_JSON",
      JSON.stringify({
        prices: [
          { provider: "openai", model: "m", from: "2026-01-01", inPerM: 1, outPerM: 1 },
          { provider: "openai", model: "m", from: "2026-06-01", inPerM: 2, outPerM: 2 },
        ],
      }),
    );
    expect(costUsd("openai", "m", 1_000_000, 0, new Date("2026-03-01"))).toBe(1);
    expect(costUsd("openai", "m", 1_000_000, 0, new Date("2026-07-01"))).toBe(2);
    expect(costUsd("openai", "m", 1_000_000, 0, new Date("2025-01-01"))).toBe(0);
    expect(costUsd("ollama", "m", 1_000_000, 0)).toBe(0);
    expect(costUsd("openai", "other", 1_000_000, 0)).toBe(0);
  });

  it("accepts a bare array override and falls back on bad JSON", () => {
    vi.stubEnv(
      "AI_PRICES_JSON",
      JSON.stringify([
        { provider: "openai", model: "m", from: "2020-01-01", inPerM: 3, outPerM: 0 },
      ]),
    );
    expect(costUsd("openai", "m", 1_000_000, 0)).toBe(3);
    vi.stubEnv("AI_PRICES_JSON", "{nope");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(costUsd("openai", "gpt-4.1-mini", 1_000_000, 0)).toBe(0.4);
    expect(warn).toHaveBeenCalled();
    vi.stubEnv("AI_PRICES_JSON", "{}");
    expect(costUsd("openai", "gpt-4.1-mini", 1_000_000, 0)).toBe(0.4);
  });

  it("never throws into the caller", () => {
    vi.spyOn(console, "log").mockImplementation(() => {
      throw new Error("EPIPE");
    });
    expect(() =>
      recordAiUsage({
        provider: "openai",
        model: "m",
        op: "o",
        tokensIn: 1,
        tokensOut: 1,
        ms: 1,
        outcome: "ok",
      }),
    ).not.toThrow();
  });
});

describe("discogsOp", () => {
  it("names operations without IDs", async () => {
    const { discogsOp } = await import("@/server/services/discogsApiClient");
    const base = "https://api.discogs.com";
    expect(discogsOp(`${base}/releases/1`)).toBe("release.get");
    expect(discogsOp(`${base}/masters/1/versions?page=2`)).toBe("master.versions");
    expect(discogsOp(`${base}/masters/1`)).toBe("master.get");
    expect(discogsOp(`${base}/artists/1/releases`)).toBe("artist.releases");
    expect(discogsOp(`${base}/artists/1`)).toBe("artist.get");
    expect(discogsOp(`${base}/users/u/wants`)).toBe("wantlist.page");
    expect(discogsOp(`${base}/users/u/wants/1`, "DELETE")).toBe("wantlist.delete");
    expect(discogsOp(`${base}/users/u/wants/1`, "put")).toBe("wantlist.put");
    expect(discogsOp(`${base}/users/u/collection/folders/0/releases`)).toBe("collection.page");
    expect(discogsOp(`${base}/users/u/collection/folders/0`)).toBe("collection.folder");
    expect(discogsOp(`${base}/marketplace/stats/1`)).toBe("marketplace.stats");
    expect(discogsOp(`${base}/marketplace/price_suggestions/1`)).toBe(
      "marketplace.price_suggestions",
    );
    expect(discogsOp(`${base}/marketplace/orders`)).toBe("marketplace.get");
    expect(discogsOp(`${base}/database/search`)).toBe("other");
  });
});

describe("sink registry across bundles (#1532)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shares sinks between two copies of the module", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.resetModules();
    const a = await import("../outbound");
    vi.resetModules();
    const b = await import("../outbound");
    expect(a).not.toBe(b);
    const seen: TelemetryEvent[] = [];
    const remove = a.addTelemetrySink((e) => seen.push(e));
    await b.outboundFetch(
      { provider: "youtube", op: "search.list" },
      "https://www.googleapis.com/youtube/v3/search",
      undefined,
      vi.fn().mockResolvedValue(new Response("{}", { status: 200 })),
    );
    expect(seen).toHaveLength(1);
    remove();
  });
});
