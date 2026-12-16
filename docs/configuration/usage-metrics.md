---
title: Usage metrics
description: Long-term counts of outbound API calls and AI usage, and a read-only Postgres role for Grafana.
sidebar:
  order: 4
---

Groovenet counts every call it makes to outside services (Discogs, Apple Music,
OpenAI, Ollama and the rest) and records AI tokens and cost. The counts stay
on your host, and nothing is sent anywhere.

Each call also writes a JSON line to the app's stdout, which is where detail
lives while your log store keeps it. The long-term numbers live in Postgres:

- `api_usage_hourly` — one row per hour, provider, operation, source and
  outcome. The app adds to it about once a minute and on shutdown, so both
  colours of a blue/green deploy can write at the same time without double
  counting.
- `api_usage_daily` — hourly rows older than 90 days, folded into one row per
  UTC day. The fold runs every few hours and is safe to repeat.

Labels are deliberately few: `provider`, `op` (a named operation such as
`release.get`, never a URL or an ID), `source` (`web`, `cli`, `mcp` or
`pipeline`) and `outcome` (`ok`, `error`, `rate_limited` or `timeout`).

## Reading the numbers

**System → API usage** shows calls, error rate and average latency per provider
for the last 24 hours and 30 days, the lowest Discogs rate-limit headroom seen
in 24 hours, YouTube quota units used since midnight Pacific against the 10,000
daily quota, and AI tokens and cost by provider and by feature (Ollama tokens
sit beside OpenAI cost). The rollup stores calls, not quota units, so YouTube
units are the call counts priced by operation (`search.list` 100,
`videos.list` 1). The rollup keeps the provider but not the model name.

From a terminal: `groovenet usage [--since 24h|7d|30d] [--by provider|op|source] [--ai] [--json]`.

`GET /api/telemetry/usage?from=&to=&groupBy=provider|op|source|provider_op&granularity=hour|day`
returns totals per bucket and group, with an overall total. In the client it is
`getApiUsage()`. Counts still in memory (under a minute old) are not included.

Workers add their own counts with `POST /api/telemetry/usage`, a batch of up to
500 buckets. Counts are added to the existing rows, so send each batch once.

## A read-only role for Grafana

Create a role that can read only the two usage tables, and point a Grafana
Postgres datasource at it for long-range dashboards:

```sql
CREATE ROLE grafana_usage LOGIN PASSWORD 'choose-a-strong-password';
GRANT CONNECT ON DATABASE djplaylist TO grafana_usage;
GRANT USAGE ON SCHEMA public TO grafana_usage;
GRANT SELECT ON api_usage_hourly, api_usage_daily TO grafana_usage;
```

Run it as the database owner, for example with
`docker compose exec db psql -U djplaylist -d djplaylist`. The role sees no
other table, so it is safe to share with a dashboard. In Grafana, add a
PostgreSQL datasource with that role, and use `hour` (or `day`) as the time
column:

```sql
SELECT $__timeGroup(hour, '1h') AS time, provider, sum(count) AS calls
FROM api_usage_hourly
WHERE $__timeFilter(hour)
GROUP BY 1, 2
ORDER BY 1
```
