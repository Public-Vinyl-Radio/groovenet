import { describe, expect, it } from "vitest";
import {
  usageBucketSchema,
  usageIngestBodySchema,
  usageJsonSchemas,
  usageQuerySchema,
  usageResponseSchema,
} from "./usage.js";

const bucket = {
  hour: "2026-12-15T10:30:00Z",
  provider: "discogs",
  op: "release.get",
  source: "pipeline",
  outcome: "ok",
  count: 3,
};

describe("usage contracts", () => {
  it("fills counter defaults on a bucket", () => {
    expect(usageBucketSchema.parse(bucket)).toMatchObject({
      error_count: 0,
      total_ms: 0,
      max_ms: 0,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
    });
  });

  it("rejects unknown outcomes and negative counts", () => {
    expect(usageBucketSchema.safeParse({ ...bucket, outcome: "weird" }).success).toBe(false);
    expect(usageBucketSchema.safeParse({ ...bucket, count: -1 }).success).toBe(false);
  });

  it("bounds the batch size", () => {
    expect(usageIngestBodySchema.safeParse({ buckets: [] }).success).toBe(false);
    expect(
      usageIngestBodySchema.safeParse({ buckets: Array.from({ length: 501 }, () => bucket) })
        .success,
    ).toBe(false);
    expect(usageIngestBodySchema.safeParse({ buckets: [bucket] }).success).toBe(true);
  });

  it("defaults the query to hourly by provider", () => {
    expect(usageQuerySchema.parse({})).toEqual({ groupBy: "provider", granularity: "hour" });
    expect(usageQuerySchema.safeParse({ groupBy: "url" }).success).toBe(false);
  });

  it("validates a response and publishes JSON schemas", () => {
    const totals = {
      count: 1,
      error_count: 0,
      total_ms: 5,
      max_ms: 5,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      min_ratelimit_remaining: null,
    };
    expect(
      usageResponseSchema.safeParse({
        from: "a",
        to: "b",
        group_by: "op",
        granularity: "day",
        totals,
        rows: [{ ...totals, bucket: "a", key: "release.get" }],
      }).success,
    ).toBe(true);
    expect(Object.keys(usageJsonSchemas)).toEqual([
      "UsageIngestBody",
      "UsageIngestResponse",
      "UsageResponse",
    ]);
  });
});
