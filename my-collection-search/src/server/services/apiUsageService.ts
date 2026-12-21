import type {
  UsageBucket,
  UsageQuery,
  UsageResponse,
  UsageRow,
  UsageTotals,
} from "@groovenet/contracts";
import {
  addCounters,
  apiUsageRepository,
  type UsageCounters,
  type UsageQueryRow,
} from "@/server/repositories/apiUsageRepository";
import { isDraining } from "@/server/services/drainState";
import { addTelemetrySink, type TelemetryEvent } from "@/server/telemetry/outbound";

/**
 * The Postgres rollup behind the usage numbers (#1519). Telemetry events are
 * counted in memory, flushed about every minute and on shutdown, and added to
 * the hourly row for their key. Adding (not replacing) is what makes it safe
 * for the app's two colours, and the download worker's own batches (#1520), to
 * flush the same keys. Hourly rows older than 90 days become daily rows.
 */

export const FLUSH_MS = 60_000;
export const RETENTION_DAYS = 90;
const COMPACT_EVERY_MS = 6 * 3_600_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// Shared across Next's separate bundles (instrumentation vs route handlers), or
// counts recorded in one would never be flushed by the other's timer (#1532).
const BUFFER_KEY = Symbol.for("groovenet.usage.buffer");
type GlobalWithBuffer = typeof globalThis & { [BUFFER_KEY]?: Map<string, UsageCounters> };
const buffer = ((globalThis as GlobalWithBuffer)[BUFFER_KEY] ??= new Map<string, UsageCounters>());

function keyOf(c: Pick<UsageCounters, "hour" | "provider" | "op" | "source" | "outcome">) {
  return [c.hour.getTime(), c.provider, c.op, c.source, c.outcome].join("\u0000");
}

/** Count one telemetry event into the in-memory buffer. */
export function recordUsageEvent(event: TelemetryEvent, now: Date = new Date()): void {
  const hour = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
  const isAi = event.evt === "ai_usage";
  const row: UsageCounters = {
    hour,
    provider: event.provider,
    op: event.op,
    // Model calls are made by the app itself, not on behalf of a client.
    source: isAi ? "pipeline" : event.source,
    outcome: event.outcome,
    count: 1,
    // A status the caller expects (`not_found`) is a handled answer, not a failure (#1558).
    error_count: event.outcome === "ok" || event.outcome === "not_found" ? 0 : 1,
    total_ms: event.ms,
    max_ms: event.ms,
    tokens_in: isAi ? event.tokens_in : 0,
    tokens_out: isAi ? event.tokens_out : 0,
    cost_usd: isAi ? event.cost_usd : 0,
    min_ratelimit_remaining:
      !isAi && event.ratelimit_remaining !== undefined ? event.ratelimit_remaining : null,
  };
  const key = keyOf(row);
  const prior = buffer.get(key);
  if (!prior) {
    buffer.set(key, row);
    return;
  }
  addCounters(prior, row);
}

/** Number of keys waiting to be flushed (for tests and the shutdown log). */
export function pendingUsageKeys(): number {
  return buffer.size;
}

/**
 * Write the buffer to Postgres. On failure the counts go back into the buffer,
 * so a database blip delays them instead of dropping them.
 */
export async function flushUsage(): Promise<number> {
  if (buffer.size === 0) return 0;
  const rows = [...buffer.values()];
  buffer.clear();
  try {
    return await apiUsageRepository.addHourly(rows);
  } catch (error) {
    for (const row of rows) {
      const prior = buffer.get(keyOf(row));
      if (!prior) {
        buffer.set(keyOf(row), row);
        continue;
      }
      addCounters(prior, row);
    }
    throw error;
  }
}

/** Fold hourly rows past the retention window into daily rows. */
export async function compactUsage(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(Math.floor((now.getTime() - RETENTION_DAYS * DAY_MS) / DAY_MS) * DAY_MS);
  return apiUsageRepository.compactBefore(cutoff);
}

/** Store a batch of counters a worker accumulated (`POST /api/telemetry/usage`). */
export async function ingestUsage(buckets: UsageBucket[]): Promise<number> {
  const rows: UsageCounters[] = buckets.map((b) => ({
    hour: new Date(b.hour),
    provider: b.provider,
    op: b.op,
    source: b.source,
    outcome: b.outcome,
    count: b.count,
    error_count: b.error_count,
    total_ms: b.total_ms,
    max_ms: b.max_ms,
    tokens_in: b.tokens_in,
    tokens_out: b.tokens_out,
    cost_usd: b.cost_usd,
    min_ratelimit_remaining: b.min_ratelimit_remaining ?? null,
  }));
  await apiUsageRepository.addHourly(rows);
  return buckets.length;
}

function emptyTotals(): UsageTotals {
  return {
    count: 0,
    error_count: 0,
    total_ms: 0,
    max_ms: 0,
    tokens_in: 0,
    tokens_out: 0,
    cost_usd: 0,
    min_ratelimit_remaining: null,
  };
}

function sumTotals(rows: UsageQueryRow[]): UsageTotals {
  const totals = emptyTotals();
  for (const row of rows) {
    totals.count += row.count;
    totals.error_count += row.error_count;
    totals.total_ms += row.total_ms;
    totals.max_ms = Math.max(totals.max_ms, row.max_ms);
    totals.tokens_in += row.tokens_in;
    totals.tokens_out += row.tokens_out;
    totals.cost_usd += row.cost_usd;
    const m = row.min_ratelimit_remaining;
    if (m !== null) {
      totals.min_ratelimit_remaining =
        totals.min_ratelimit_remaining === null ? m : Math.min(totals.min_ratelimit_remaining, m);
    }
  }
  return totals;
}

/** `GET /api/telemetry/usage`: totals per bucket and `groupBy` value. Unflushed in-memory counts are not included. */
export async function readUsage(
  query: UsageQuery & {
    groupBy: NonNullable<UsageQuery["groupBy"]>;
    granularity: NonNullable<UsageQuery["granularity"]>;
  },
  now: Date = new Date(),
): Promise<UsageResponse> {
  const to = query.to ? new Date(query.to) : now;
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - DAY_MS);
  const rows: UsageRow[] = await apiUsageRepository.query({
    from,
    to,
    groupBy: query.groupBy,
    granularity: query.granularity,
  });
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    group_by: query.groupBy,
    granularity: query.granularity,
    totals: sumTotals(rows),
    rows,
  };
}

type GlobalWithUsage = typeof globalThis & {
  __groovenetUsageRollup?: boolean;
};

/**
 * Register the counter sink and start the flush and compaction timers
 * (instrumentation.ts); a second call is a no-op. Flushes once more on SIGTERM,
 * ahead of the process exiting. Both colours run this during a deploy; the
 * adding upsert and the idempotent compaction make that safe.
 */
export function startUsageRollup(): void {
  const g = globalThis as GlobalWithUsage;
  if (g.__groovenetUsageRollup) return;
  g.__groovenetUsageRollup = true;
  addTelemetrySink((event) => recordUsageEvent(event));

  let flushing = false;
  const flush = async () => {
    if (flushing) return;
    flushing = true;
    try {
      await flushUsage();
    } catch (error) {
      console.error("[usage] flush failed:", error instanceof Error ? error.message : error);
    } finally {
      flushing = false;
    }
  };
  setInterval(() => void flush(), FLUSH_MS).unref();

  const compact = async () => {
    if (isDraining()) return;
    try {
      const moved = await compactUsage();
      if (moved > 0) console.log(`[usage] compacted ${moved} hourly rows into daily rows`);
    } catch (error) {
      console.error("[usage] compaction failed:", error instanceof Error ? error.message : error);
    }
  };
  setTimeout(() => void compact(), 5 * 60_000).unref();
  setInterval(() => void compact(), COMPACT_EVERY_MS).unref();

  process.once("SIGTERM", () => {
    void flush();
  });
  console.log("[usage] rollup started");
}
