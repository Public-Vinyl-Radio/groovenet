import { describe, expect, it } from "vitest";
import type { UsageResponse, UsageRow } from "@groovenet/contracts";
import {
  buildApiUsageView,
  groupAiByProvider,
  lowestHeadroom,
  summarizeRows,
  youtubeUnitsUsed,
} from "./apiUsageSummary";
import { emptyUsage, usageFixture } from "@/stories/fixtures/apiUsage";

const row = (patch: Partial<UsageRow>): UsageRow => ({
  bucket: "b",
  key: "k",
  count: 1,
  error_count: 0,
  total_ms: 10,
  max_ms: 10,
  tokens_in: 0,
  tokens_out: 0,
  cost_usd: 0,
  min_ratelimit_remaining: null,
  ...patch,
});
const res = (rows: UsageRow[]) => ({ rows }) as UsageResponse;

describe("summarizeRows", () => {
  it("sums buckets per key, computes rates and sorts busiest first", () => {
    const lines = summarizeRows([
      row({ key: "a", count: 2, error_count: 1, total_ms: 100 }),
      row({ key: "b", count: 10, total_ms: 50, tokens_in: 5, tokens_out: 6, cost_usd: 1 }),
      row({ key: "a", count: 2, total_ms: 100, tokens_in: 1, tokens_out: 2, cost_usd: 0.5 }),
      row({ key: "z", count: 0 }),
    ]);
    expect(lines.map((l) => l.key)).toEqual(["b", "a"]);
    expect(lines[1]).toMatchObject({
      count: 4,
      errorPct: 25,
      avgMs: 50,
      tokensIn: 1,
      tokensOut: 2,
      costUsd: 0.5,
    });
  });
  it("orders ties by key", () => {
    expect(summarizeRows([row({ key: "b" }), row({ key: "a" })]).map((l) => l.key)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("headroom and quota", () => {
  it("takes the lowest reported headroom for one provider", () => {
    const r = res([
      row({ key: "discogs", min_ratelimit_remaining: 30 }),
      row({ key: "discogs", min_ratelimit_remaining: 12 }),
      row({ key: "discogs", min_ratelimit_remaining: null }),
      row({ key: "other", min_ratelimit_remaining: 1 }),
    ]);
    expect(lowestHeadroom(r, "discogs")).toBe(12);
    expect(lowestHeadroom(r, "nobody")).toBeNull();
  });
  it("prices YouTube calls in quota units and ignores other ops", () => {
    expect(
      youtubeUnitsUsed(
        res([
          row({ key: "search.list", count: 3 }),
          row({ key: "videos.list", count: 4 }),
          row({ key: "release.get", count: 99 }),
        ]),
      ),
    ).toBe(304);
  });
});

describe("buildApiUsageView", () => {
  const snapshot = (today = false) => ({
    day: usageFixture({ groupBy: "provider", granularity: "hour", today: false }),
    month: usageFixture({ groupBy: "provider", granularity: "day", today: false }),
    ops: usageFixture({ groupBy: "provider_op", granularity: "day", today: false }),
    quotaDay: usageFixture({ groupBy: "op", granularity: "hour", today: today || true }),
  });

  it("builds the card's parts from the four reads", () => {
    const view = buildApiUsageView(snapshot());
    expect(view.empty).toBe(false);
    expect(view.discogsHeadroom).toBe(38);
    expect(view.youtube).toEqual({ used: 1230, quota: 10_000 });
    expect(view.providers.map((p) => p.key)).toEqual([
      "discogs",
      "apple_music",
      "bandcamp",
      "openai",
      "youtube",
      "ollama",
      "wikidata",
    ]);
    expect(view.providers[0].month.count).toBe(5400);
    expect(view.providers[0].day?.count).toBe(320);
    expect(view.providers.find((p) => p.key === "youtube")?.day).toBeNull();
    expect(view.ai.map((g) => g.provider.key)).toEqual(["openai", "ollama"]);
    expect(view.ai[0].features.map((f) => f.key)).toEqual([
      "album.enrich",
      "track.metadata",
      "embedding",
    ]);
  });

  it("is empty with no calls, and hides YouTube when unused", () => {
    const view = buildApiUsageView({
      day: emptyUsage("provider", "hour"),
      month: emptyUsage("provider", "day"),
      ops: emptyUsage("provider_op", "day"),
      quotaDay: emptyUsage("op", "hour"),
    });
    expect(view).toMatchObject({ empty: true, youtube: null, discogsHeadroom: null });
  });

  it("shows YouTube when only today's quota rows exist", () => {
    const view = buildApiUsageView({
      ...snapshot(),
      month: emptyUsage("provider", "day"),
    });
    expect(view.youtube?.used).toBe(1230);
  });
});

describe("groupAiByProvider", () => {
  it("nests features under their provider, summing totals, by cost then calls", () => {
    const groups = groupAiByProvider([
      row({ key: "openai/a", count: 10, error_count: 1, total_ms: 100, cost_usd: 1, tokens_in: 5 }),
      row({ key: "openai/b", count: 30, total_ms: 300, cost_usd: 2, tokens_out: 7 }),
      row({ key: "ollama/c", count: 100, tokens_in: 9 }),
      row({ key: "ollama/d", count: 200, tokens_in: 9 }),
      row({ key: "discogs/release.get", count: 999 }),
      row({ key: "bare", count: 1, tokens_in: 1 }),
    ]);
    expect(groups.map((g) => g.provider.key)).toEqual(["openai", "ollama", "bare"]);
    expect(groups[0].features.map((f) => f.key)).toEqual(["b", "a"]);
    expect(groups[0].provider).toMatchObject({
      count: 40,
      costUsd: 3,
      tokensIn: 5,
      tokensOut: 7,
      avgMs: 10,
      errorPct: 2.5,
    });
    expect(groups[1].features.map((f) => f.key)).toEqual(["d", "c"]);
    expect(groups[2].features[0].key).toBe("bare");
  });
});
