import type { UsageResponse } from "@groovenet/contracts";
import { http } from "@/services/http";
import { pacificDayStart } from "@/lib/pacificDay";

export type { UsageResponse };

const DAY_MS = 86_400_000;

export interface ApiUsageSnapshot {
  /** Last 24 hours by provider, hourly. */
  day: UsageResponse;
  /** Last 30 days by provider, daily. */
  month: UsageResponse;
  /** Last 30 days by provider and operation ("openai/album.enrich"), daily. */
  ops: UsageResponse;
  /** Since midnight Pacific, by operation, hourly: the YouTube quota day. */
  quotaDay: UsageResponse;
}

function usage(from: Date, to: Date, groupBy: string, granularity: string) {
  const query = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
    groupBy,
    granularity,
  });
  return http<UsageResponse>(`/api/telemetry/usage?${query}`, { cache: "no-store" });
}

/** Everything the System page's API usage card shows, in four reads of the rollup (#1521). */
export async function fetchApiUsage(now: Date = new Date()): Promise<ApiUsageSnapshot> {
  const [day, month, ops, quotaDay] = await Promise.all([
    usage(new Date(now.getTime() - DAY_MS), now, "provider", "hour"),
    usage(new Date(now.getTime() - 30 * DAY_MS), now, "provider", "day"),
    usage(new Date(now.getTime() - 30 * DAY_MS), now, "provider_op", "day"),
    usage(pacificDayStart(now), now, "op", "hour"),
  ]);
  return { day, month, ops, quotaDay };
}
