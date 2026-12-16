import type { UsageResponse, UsageRow } from "@groovenet/contracts";
import type { ApiUsageSnapshot } from "@/services/internalApi/usage";

export const YOUTUBE_DAILY_QUOTA = 10_000;
/** Quota units per YouTube operation (Data API v3 cost table); the rollup stores calls, not units. */
export const YOUTUBE_UNITS: Record<string, number> = { "search.list": 100, "videos.list": 1 };

export interface UsageLine {
  key: string;
  count: number;
  errorPct: number;
  avgMs: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

/** One line per key, summed over buckets, busiest first. */
export function summarizeRows(rows: UsageRow[]): UsageLine[] {
  const sums = new Map<string, UsageRow>();
  for (const r of rows) {
    const s = sums.get(r.key);
    if (!s) {
      sums.set(r.key, { ...r });
      continue;
    }
    s.count += r.count;
    s.error_count += r.error_count;
    s.total_ms += r.total_ms;
    s.tokens_in += r.tokens_in;
    s.tokens_out += r.tokens_out;
    s.cost_usd += r.cost_usd;
  }
  return [...sums.values()]
    .filter((s) => s.count > 0)
    .map((s) => ({
      key: s.key,
      count: s.count,
      errorPct: (s.error_count / s.count) * 100,
      avgMs: s.total_ms / s.count,
      tokensIn: s.tokens_in,
      tokensOut: s.tokens_out,
      costUsd: s.cost_usd,
    }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export const isAiLine = (l: UsageLine) => l.tokensIn + l.tokensOut > 0 || l.costUsd > 0;

/** The lowest rate-limit headroom a provider reported in the response, or null. */
export function lowestHeadroom(res: UsageResponse, provider: string): number | null {
  let low: number | null = null;
  for (const r of res.rows) {
    if (r.key !== provider || r.min_ratelimit_remaining === null) continue;
    low = low === null ? r.min_ratelimit_remaining : Math.min(low, r.min_ratelimit_remaining);
  }
  return low;
}

export function youtubeUnitsUsed(res: UsageResponse): number {
  return res.rows.reduce((sum, r) => sum + r.count * (YOUTUBE_UNITS[r.key] ?? 0), 0);
}

export interface ApiUsageView {
  empty: boolean;
  day: UsageLine[];
  month: UsageLine[];
  discogsHeadroom: number | null;
  youtube: { used: number; quota: number } | null;
  aiByProvider: UsageLine[];
  aiByFeature: UsageLine[];
}

export function buildApiUsageView(s: ApiUsageSnapshot): ApiUsageView {
  const month = summarizeRows(s.month.rows);
  const used = youtubeUnitsUsed(s.quotaDay);
  const usesYoutube = month.some((l) => l.key === "youtube") || used > 0;
  return {
    empty: month.length === 0,
    day: summarizeRows(s.day.rows),
    month,
    discogsHeadroom: lowestHeadroom(s.day, "discogs"),
    youtube: usesYoutube ? { used, quota: YOUTUBE_DAILY_QUOTA } : null,
    aiByProvider: month.filter(isAiLine),
    aiByFeature: summarizeRows(s.ops.rows).filter(isAiLine),
  };
}
