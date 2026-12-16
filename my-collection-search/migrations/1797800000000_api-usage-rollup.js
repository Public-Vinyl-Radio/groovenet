/**
 * Long-term counts of calls to outside services and AI usage (#1519).
 * `api_usage_hourly` holds one row per (hour, provider, op, source, outcome);
 * the app adds to it, so both blue/green colours flushing is safe. Hourly rows
 * older than 90 days are compacted into `api_usage_daily` (same columns, per
 * UTC day) by a pass that is safe to run twice. Additive: the previous release
 * neither reads nor writes either table.
 */
const COLUMNS = `
    provider text NOT NULL,
    op text NOT NULL,
    source text NOT NULL,
    outcome text NOT NULL,
    count bigint NOT NULL DEFAULT 0,
    error_count bigint NOT NULL DEFAULT 0,
    total_ms bigint NOT NULL DEFAULT 0,
    max_ms integer NOT NULL DEFAULT 0,
    tokens_in bigint NOT NULL DEFAULT 0,
    tokens_out bigint NOT NULL DEFAULT 0,
    cost_usd numeric(14, 6) NOT NULL DEFAULT 0,
    min_ratelimit_remaining integer`;

export const up = (pgm) =>
  pgm.sql(`
  CREATE TABLE api_usage_hourly (
    hour timestamptz NOT NULL,
    ${COLUMNS},
    PRIMARY KEY (hour, provider, op, source, outcome)
  );
  CREATE INDEX api_usage_hourly_provider_hour_idx ON api_usage_hourly (provider, hour);

  CREATE TABLE api_usage_daily (
    day date NOT NULL,
    ${COLUMNS},
    PRIMARY KEY (day, provider, op, source, outcome)
  );
`);

export const down = (pgm) => {
  pgm.dropTable("api_usage_daily");
  pgm.dropTable("api_usage_hourly");
};
