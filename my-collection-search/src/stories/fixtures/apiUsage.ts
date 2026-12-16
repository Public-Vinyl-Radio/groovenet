import type { UsageResponse, UsageRow } from "@groovenet/contracts";

const row = (key: string, patch: Partial<UsageRow>): UsageRow => ({
  bucket: "2026-12-16T00:00:00.000Z",
  key,
  count: 0,
  error_count: 0,
  total_ms: 0,
  max_ms: 0,
  tokens_in: 0,
  tokens_out: 0,
  cost_usd: 0,
  min_ratelimit_remaining: null,
  ...patch,
});

const response = (
  group_by: UsageResponse["group_by"],
  granularity: UsageResponse["granularity"],
  rows: UsageRow[],
): UsageResponse => ({
  from: "2026-11-16T00:00:00.000Z",
  to: "2026-12-16T00:00:00.000Z",
  group_by,
  granularity,
  totals: {
    count: 0,
    error_count: 0,
    total_ms: 0,
    max_ms: 0,
    tokens_in: 0,
    tokens_out: 0,
    cost_usd: 0,
    min_ratelimit_remaining: null,
  },
  rows,
});

/** Which providers a fixture includes: the full prod-like set, or a single one. */
export type UsageShape = "full" | "single" | "quota-only";

/** Responses for the card's four reads, as `GET /api/telemetry/usage` returns them. */
export function usageFixture(request: {
  groupBy: string;
  granularity: string;
  today: boolean;
  shape?: UsageShape;
}) {
  const { groupBy, granularity, today, shape = "full" } = request;
  const single = shape === "single";
  if (groupBy === "provider" && granularity === "hour") {
    if (shape === "quota-only") return response("provider", "hour", []);
    return response(
      "provider",
      "hour",
      single
        ? [
            row("discogs", {
              count: 320,
              error_count: 4,
              total_ms: 160_000,
              min_ratelimit_remaining: 38,
            }),
          ]
        : [
            row("discogs", {
              count: 320,
              error_count: 4,
              total_ms: 160_000,
              min_ratelimit_remaining: 38,
            }),
            row("apple_music", { count: 80, error_count: 8, total_ms: 24_000 }),
            row("openai", {
              count: 12,
              total_ms: 18_000,
              tokens_in: 21_000,
              tokens_out: 3_400,
              cost_usd: 0.0412,
            }),
          ],
    );
  }
  if (groupBy === "provider") {
    if (shape === "quota-only") return response("provider", "day", [row("youtube", { count: 12 })]);
    if (single)
      return response("provider", "day", [
        row("discogs", {
          count: 5400,
          error_count: 40,
          total_ms: 2_700_000,
          min_ratelimit_remaining: 12,
        }),
      ]);
    return response("provider", "day", [
      row("discogs", {
        count: 5400,
        error_count: 40,
        total_ms: 2_700_000,
        min_ratelimit_remaining: 12,
      }),
      row("apple_music", { count: 1300, error_count: 90, total_ms: 390_000 }),
      row("youtube", { count: 140, error_count: 2, total_ms: 56_000 }),
      row("bandcamp", { count: 260, error_count: 5, total_ms: 130_000 }),
      row("wikidata", { count: 64, total_ms: 32_000 }),
      row("openai", {
        count: 210,
        error_count: 3,
        total_ms: 300_000,
        tokens_in: 410_000,
        tokens_out: 52_000,
        cost_usd: 0.83,
      }),
      row("ollama", { count: 95, total_ms: 570_000, tokens_in: 120_000, tokens_out: 9_000 }),
    ]);
  }
  if (today) {
    return response(
      "op",
      "hour",
      shape === "single"
        ? []
        : [row("search.list", { count: 12 }), row("videos.list", { count: 30 })],
    );
  }
  if (shape !== "full") return response(groupBy as "op", "day", []);
  const feature = (provider: string, op: string, patch: Partial<UsageRow>) =>
    row(groupBy === "provider_op" ? `${provider}/${op}` : op, patch);
  return response(groupBy as "op", "day", [
    feature("openai", "album.enrich", {
      count: 150,
      total_ms: 225_000,
      tokens_in: 330_000,
      tokens_out: 40_000,
      cost_usd: 0.61,
    }),
    feature("openai", "track.metadata", {
      count: 60,
      total_ms: 75_000,
      tokens_in: 80_000,
      tokens_out: 12_000,
      cost_usd: 0.22,
    }),
    feature("openai", "embedding", {
      count: 1900,
      total_ms: 380_000,
      tokens_in: 900_000,
      cost_usd: 0.000019,
    }),
    feature("ollama", "album.facts", {
      count: 95,
      total_ms: 570_000,
      tokens_in: 120_000,
      tokens_out: 9_000,
    }),
    feature("discogs", "release.get", { count: 5400 }),
  ]);
}

export const emptyUsage = (
  groupBy: UsageResponse["group_by"],
  granularity: UsageResponse["granularity"],
) => response(groupBy, granularity, []);
