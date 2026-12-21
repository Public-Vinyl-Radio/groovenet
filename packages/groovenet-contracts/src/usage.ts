import { z } from "zod";

// Outbound API and AI usage rollup (#1519). Counts are kept per hour in
// Postgres; hourly rows older than 90 days are compacted into daily rows.

export const USAGE_OUTCOMES = ["ok", "error", "rate_limited", "timeout", "not_found"] as const;
export const usageOutcomeSchema = z.enum(USAGE_OUTCOMES);
export const USAGE_GROUP_BY = ["provider", "op", "source", "provider_op"] as const;
export const usageGroupBySchema = z.enum(USAGE_GROUP_BY);
export const USAGE_GRANULARITIES = ["hour", "day"] as const;
export const usageGranularitySchema = z.enum(USAGE_GRANULARITIES);

const label = z.string().min(1).max(100);
const count = z.number().int().nonnegative().max(1_000_000_000);

/** One batch of counters a worker has accumulated for a single `(hour, provider, op, source, outcome)` key. */
export const usageBucketSchema = z.object({
  /** Any instant inside the hour (ISO 8601); the server truncates it. */
  hour: z.iso.datetime({ offset: true }),
  provider: label,
  op: label,
  source: label,
  outcome: usageOutcomeSchema,
  count: count,
  error_count: count.default(0),
  total_ms: z.number().nonnegative().max(1e12).default(0),
  max_ms: z.number().nonnegative().max(1e9).default(0),
  tokens_in: count.default(0),
  tokens_out: count.default(0),
  cost_usd: z.number().nonnegative().max(1e6).default(0),
  /** Lowest provider rate-limit headroom seen in the batch, when the provider reports one. */
  min_ratelimit_remaining: z.number().int().nullable().optional(),
});

/** `POST /api/telemetry/usage`: at most 500 buckets per request. */
export const usageIngestBodySchema = z.object({
  buckets: z.array(usageBucketSchema).min(1).max(500),
});

export const usageIngestResponseSchema = z.object({
  accepted: z.number().int().nonnegative(),
});

export const usageQuerySchema = z.object({
  /** ISO 8601 instant, inclusive. Defaults to 24 hours before `to`. */
  from: z.iso.datetime({ offset: true }).optional(),
  /** ISO 8601 instant, exclusive. Defaults to now. */
  to: z.iso.datetime({ offset: true }).optional(),
  groupBy: usageGroupBySchema.default("provider"),
  granularity: usageGranularitySchema.default("hour"),
});

export const usageRowSchema = z.object({
  /** Start of the hour or day this row covers. */
  bucket: z.string(),
  /** The `groupBy` value: a provider, an op or a source. */
  key: z.string(),
  count: z.number().int().nonnegative(),
  error_count: z.number().int().nonnegative(),
  total_ms: z.number().nonnegative(),
  max_ms: z.number().nonnegative(),
  tokens_in: z.number().int().nonnegative(),
  tokens_out: z.number().int().nonnegative(),
  cost_usd: z.number().nonnegative(),
  min_ratelimit_remaining: z.number().int().nullable(),
});

export const usageTotalsSchema = usageRowSchema.omit({ bucket: true, key: true });

export const usageResponseSchema = z.object({
  from: z.string(),
  to: z.string(),
  group_by: usageGroupBySchema,
  granularity: usageGranularitySchema,
  totals: usageTotalsSchema,
  /** One row per bucket and key, oldest first. */
  rows: z.array(usageRowSchema),
});

export type UsageBucket = z.infer<typeof usageBucketSchema>;
export type UsageIngestBody = z.input<typeof usageIngestBodySchema>;
export type UsageIngestResponse = z.infer<typeof usageIngestResponseSchema>;
export type UsageQuery = z.input<typeof usageQuerySchema>;
export type UsageRow = z.infer<typeof usageRowSchema>;
export type UsageTotals = z.infer<typeof usageTotalsSchema>;
export type UsageResponse = z.infer<typeof usageResponseSchema>;

export const usageJsonSchemas = {
  UsageIngestBody: z.toJSONSchema(usageIngestBodySchema, { io: "input" }),
  UsageIngestResponse: z.toJSONSchema(usageIngestResponseSchema),
  UsageResponse: z.toJSONSchema(usageResponseSchema),
} as const;
