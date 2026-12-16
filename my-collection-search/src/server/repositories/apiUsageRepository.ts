import type { PoolClient } from "pg";
import { dbQuery, withDbTransaction } from "@/lib/serverDb";

/** Counters for one `(hour, provider, op, source, outcome)` key. */
export type UsageCounters = {
  hour: Date;
  provider: string;
  op: string;
  source: string;
  outcome: string;
  count: number;
  error_count: number;
  total_ms: number;
  max_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  min_ratelimit_remaining: number | null;
};

export type UsageGroupBy = "provider" | "op" | "source" | "provider_op";

export type UsageQueryRow = {
  bucket: string;
  key: string;
  count: number;
  error_count: number;
  total_ms: number;
  max_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  min_ratelimit_remaining: number | null;
};

const PARAMS_PER_ROW = 13;
// Postgres allows 65535 bind parameters in one statement.
const CHUNK = 500;

/** Add `row`'s counters into `into`, in place. */
export function addCounters(into: UsageCounters, row: UsageCounters): void {
  into.count += row.count;
  into.error_count += row.error_count;
  into.total_ms += row.total_ms;
  into.max_ms = Math.max(into.max_ms, row.max_ms);
  into.tokens_in += row.tokens_in;
  into.tokens_out += row.tokens_out;
  into.cost_usd += row.cost_usd;
  const a = into.min_ratelimit_remaining;
  const b = row.min_ratelimit_remaining;
  into.min_ratelimit_remaining = a === null ? b : b === null ? a : Math.min(a, b);
}

/** Collapse repeated keys so one INSERT never touches a row twice (that is a Postgres error). */
function mergeKeys(rows: UsageCounters[]): UsageCounters[] {
  const merged = new Map<string, UsageCounters>();
  for (const row of rows) {
    const hour = new Date(Math.floor(row.hour.getTime() / 3_600_000) * 3_600_000);
    const key = [hour.toISOString(), row.provider, row.op, row.source, row.outcome].join("\u0000");
    const prior = merged.get(key);
    if (!prior) {
      merged.set(key, { ...row, hour });
      continue;
    }
    addCounters(prior, row);
  }
  return [...merged.values()];
}

async function upsertChunk(client: PoolClient, rows: UsageCounters[]): Promise<void> {
  const params: unknown[] = [];
  const tuples = rows.map((row, i) => {
    params.push(
      row.hour,
      row.provider,
      row.op,
      row.source,
      row.outcome,
      Math.round(row.count),
      Math.round(row.error_count),
      Math.round(row.total_ms),
      Math.round(row.max_ms),
      Math.round(row.tokens_in),
      Math.round(row.tokens_out),
      row.cost_usd,
      row.min_ratelimit_remaining,
    );
    const base = i * PARAMS_PER_ROW;
    return `(${Array.from({ length: PARAMS_PER_ROW }, (_, j) => `$${base + j + 1}`).join(", ")})`;
  });
  await client.query(
    `INSERT INTO api_usage_hourly
       (hour, provider, op, source, outcome, count, error_count, total_ms, max_ms,
        tokens_in, tokens_out, cost_usd, min_ratelimit_remaining)
     VALUES ${tuples.join(", ")}
     ON CONFLICT (hour, provider, op, source, outcome) DO UPDATE SET
       count = api_usage_hourly.count + EXCLUDED.count,
       error_count = api_usage_hourly.error_count + EXCLUDED.error_count,
       total_ms = api_usage_hourly.total_ms + EXCLUDED.total_ms,
       max_ms = GREATEST(api_usage_hourly.max_ms, EXCLUDED.max_ms),
       tokens_in = api_usage_hourly.tokens_in + EXCLUDED.tokens_in,
       tokens_out = api_usage_hourly.tokens_out + EXCLUDED.tokens_out,
       cost_usd = api_usage_hourly.cost_usd + EXCLUDED.cost_usd,
       min_ratelimit_remaining =
         LEAST(api_usage_hourly.min_ratelimit_remaining, EXCLUDED.min_ratelimit_remaining)`,
    params,
  );
}

const GROUP_COLUMN: Record<UsageGroupBy, string> = {
  provider: "provider",
  op: "op",
  source: "source",
  // "openai/album.enrich": an AI feature under the provider that served it (#1534)
  provider_op: "provider || '/' || op",
};

export const apiUsageRepository = {
  /**
   * Add counters to the hourly rows. The update adds rather than replaces, so two
   * app colours (or a worker and the app) flushing the same key sum correctly.
   */
  async addHourly(rows: UsageCounters[]): Promise<number> {
    const merged = mergeKeys(rows);
    if (merged.length === 0) return 0;
    await withDbTransaction(async (client) => {
      for (let i = 0; i < merged.length; i += CHUNK) {
        await upsertChunk(client, merged.slice(i, i + CHUNK));
      }
    });
    return merged.length;
  },

  /**
   * Fold hourly rows from before `cutoff` into per-day rows and delete them, in
   * one transaction. Safe to run twice: a second pass finds nothing to fold, and
   * two passes at once serialise on the delete's row locks, so a row is never
   * folded into the daily table twice.
   */
  async compactBefore(cutoff: Date): Promise<number> {
    return withDbTransaction(async (client) => {
      const { rows } = await client.query<{ count: string }>(
        `WITH moved AS (
           DELETE FROM api_usage_hourly WHERE hour < $1 RETURNING *
         ), folded AS (
           INSERT INTO api_usage_daily
             (day, provider, op, source, outcome, count, error_count, total_ms, max_ms,
              tokens_in, tokens_out, cost_usd, min_ratelimit_remaining)
           SELECT (hour AT TIME ZONE 'UTC')::date, provider, op, source, outcome,
                  sum(count), sum(error_count), sum(total_ms), max(max_ms),
                  sum(tokens_in), sum(tokens_out), sum(cost_usd), min(min_ratelimit_remaining)
           FROM moved
           GROUP BY 1, provider, op, source, outcome
           ON CONFLICT (day, provider, op, source, outcome) DO UPDATE SET
             count = api_usage_daily.count + EXCLUDED.count,
             error_count = api_usage_daily.error_count + EXCLUDED.error_count,
             total_ms = api_usage_daily.total_ms + EXCLUDED.total_ms,
             max_ms = GREATEST(api_usage_daily.max_ms, EXCLUDED.max_ms),
             tokens_in = api_usage_daily.tokens_in + EXCLUDED.tokens_in,
             tokens_out = api_usage_daily.tokens_out + EXCLUDED.tokens_out,
             cost_usd = api_usage_daily.cost_usd + EXCLUDED.cost_usd,
             min_ratelimit_remaining =
               LEAST(api_usage_daily.min_ratelimit_remaining, EXCLUDED.min_ratelimit_remaining)
           RETURNING 1
         )
         SELECT count(*)::text AS count FROM moved`,
        [cutoff],
      );
      return Number(rows[0]?.count ?? 0);
    });
  },

  /**
   * Totals per bucket and `groupBy` value in `[from, to)`. Hourly granularity reads
   * hourly rows only; daily reads hourly rows (truncated to a UTC day) and the
   * compacted daily rows together, so a window spanning the 90-day line is whole.
   */
  async query(params: {
    from: Date;
    to: Date;
    groupBy: UsageGroupBy;
    granularity: "hour" | "day";
  }): Promise<UsageQueryRow[]> {
    const col = GROUP_COLUMN[params.groupBy];
    const measures = `provider, op, source, outcome, count, error_count, total_ms, max_ms,
        tokens_in, tokens_out, cost_usd, min_ratelimit_remaining`;
    const source =
      params.granularity === "hour"
        ? `SELECT hour AS bucket, ${measures} FROM api_usage_hourly WHERE hour >= $1 AND hour < $2`
        : `SELECT date_trunc('day', hour AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS bucket, ${measures}
             FROM api_usage_hourly WHERE hour >= $1 AND hour < $2
           UNION ALL
           SELECT day::timestamp AT TIME ZONE 'UTC' AS bucket, ${measures}
             FROM api_usage_daily
            WHERE day::timestamp AT TIME ZONE 'UTC' >= date_trunc('day', $1::timestamptz AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
              AND day::timestamp AT TIME ZONE 'UTC' < $2`;
    const { rows } = await dbQuery<{
      bucket: Date;
      key: string;
      count: string;
      error_count: string;
      total_ms: string;
      max_ms: number;
      tokens_in: string;
      tokens_out: string;
      cost_usd: string;
      min_ratelimit_remaining: number | null;
    }>(
      `SELECT bucket, ${col} AS key,
              sum(count) AS count, sum(error_count) AS error_count, sum(total_ms) AS total_ms,
              max(max_ms) AS max_ms, sum(tokens_in) AS tokens_in, sum(tokens_out) AS tokens_out,
              sum(cost_usd) AS cost_usd, min(min_ratelimit_remaining) AS min_ratelimit_remaining
         FROM (${source}) u
        GROUP BY bucket, ${col}
        ORDER BY bucket, ${col}`,
      [params.from, params.to],
    );
    return rows.map((r) => ({
      bucket: r.bucket.toISOString(),
      key: r.key,
      count: Number(r.count),
      error_count: Number(r.error_count),
      total_ms: Number(r.total_ms),
      max_ms: r.max_ms,
      tokens_in: Number(r.tokens_in),
      tokens_out: Number(r.tokens_out),
      cost_usd: Number(r.cost_usd),
      min_ratelimit_remaining: r.min_ratelimit_remaining,
    }));
  },
};
