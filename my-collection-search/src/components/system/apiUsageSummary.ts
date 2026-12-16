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

/** One provider's row in the merged table: the 30-day line and, if it called in the last 24 h, that line. */
export interface ProviderUsage {
  key: string;
  day: UsageLine | null;
  month: UsageLine;
}

/** An AI provider with its features nested under it; the total is the sum of the features. */
export interface AiGroup {
  provider: UsageLine;
  features: UsageLine[];
}

export interface ApiUsageView {
  empty: boolean;
  providers: ProviderUsage[];
  discogsHeadroom: number | null;
  youtube: { used: number; quota: number } | null;
  ai: AiGroup[];
}

const byCostThenCalls = (a: UsageLine, b: UsageLine) =>
  b.costUsd - a.costUsd || b.count - a.count || a.key.localeCompare(b.key);

/** Splits `provider_op` rows ("openai/album.enrich") into providers with their features. */
export function groupAiByProvider(rows: UsageRow[]): AiGroup[] {
  const groups = new Map<string, UsageLine[]>();
  for (const line of summarizeRows(rows).filter(isAiLine)) {
    const slash = line.key.indexOf("/");
    const provider = slash < 0 ? line.key : line.key.slice(0, slash);
    const feature = { ...line, key: slash < 0 ? line.key : line.key.slice(slash + 1) };
    groups.set(provider, [...(groups.get(provider) ?? []), feature]);
  }
  return [...groups]
    .map(([key, features]) => {
      const count = features.reduce((n, f) => n + f.count, 0);
      const sum = (pick: (f: UsageLine) => number) => features.reduce((n, f) => n + pick(f), 0);
      const errors = sum((f) => (f.errorPct / 100) * f.count);
      return {
        provider: {
          key,
          count,
          errorPct: (errors / count) * 100,
          avgMs: sum((f) => f.avgMs * f.count) / count,
          tokensIn: sum((f) => f.tokensIn),
          tokensOut: sum((f) => f.tokensOut),
          costUsd: sum((f) => f.costUsd),
        },
        features: features.sort(byCostThenCalls),
      };
    })
    .sort((a, b) => byCostThenCalls(a.provider, b.provider));
}

export function buildApiUsageView(s: ApiUsageSnapshot): ApiUsageView {
  const month = summarizeRows(s.month.rows);
  const day = new Map(summarizeRows(s.day.rows).map((l) => [l.key, l]));
  const used = youtubeUnitsUsed(s.quotaDay);
  const usesYoutube = month.some((l) => l.key === "youtube") || used > 0;
  return {
    empty: month.length === 0,
    providers: month.map((m) => ({ key: m.key, day: day.get(m.key) ?? null, month: m })),
    discogsHeadroom: lowestHeadroom(s.day, "discogs"),
    youtube: usesYoutube ? { used, quota: YOUTUBE_DAILY_QUOTA } : null,
    ai: groupAiByProvider(s.ops.rows),
  };
}
