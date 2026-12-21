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
`pipeline`) and `outcome` (`ok`, `error`, `rate_limited`, `timeout` or
`not_found`). `not_found` is a status the caller expects and handles, such as a
404 from Discogs for a release that is gone or for price suggestions on an
account without seller settings. It counts as a call but not as an error, and
it logs at `level: "info"`. The two marketplace calls have their own ops,
`marketplace.stats` and `marketplace.price_suggestions`.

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

## Grafana dashboards

Two dashboards ship in the repo under `docs/observability/grafana/`. Nothing
here is needed unless you already run Grafana.

- `usage-loki.json` is the detail view for as long as Loki keeps logs: calls per
  minute by provider, error rate, rate-limited calls, timeouts, average and p95
  latency by operation, AI cost and tokens by model, and a table of recent
  failures. Filter it by `container` and `source`.
- `usage-postgres.json` is the long view, from `api_usage_hourly` and
  `api_usage_daily` together (so ranges past 90 days stay whole): daily calls,
  error rate and latency by provider, AI cost by feature and by month, tokens in
  and out, and a table of the busiest operations. Filter it by provider and
  source. It groups cost by `op` (the feature), because the rollup does not
  keep the model; the Loki dashboard shows cost by model.

### Loki

The Loki dashboard reads the JSON lines in container stdout (`evt` of
`outbound` or `ai_usage`) shipped by Alloy with `job="docker"` and a
`container` label. The queries filter on the line text, then `| json`, because
`evt`, `provider` and the rest are fields in the line, not labels. If your
Alloy labels differ, change `{job="docker"}` in the queries.

### Provision

1. Create the read-only role from the section above and a Grafana PostgreSQL
   datasource for it. Use `grafana_usage`, the database name, and TLS if the
   database is not on the same host.
2. Import the JSON through **Dashboards → New → Import**, or provision both
   files with a file provider:

   ```yaml
   apiVersion: 1
   providers:
     - name: groovenet
       folder: Groovenet
       type: file
       options:
         path: /var/lib/grafana/dashboards/groovenet
   ```

   Copy `usage-loki.json` and `usage-postgres.json` into that path.

3. Open each dashboard and pick the Loki or PostgreSQL datasource in the
   `Loki` and `Postgres` variables at the top. Both are variables, so no UID is
   baked into the JSON.

Dashboards written against Grafana 13 and Loki 3.7.

## Inbound hotspots

The in-stack proxy (`proxy`, Caddy) writes one JSON line per request to its
stdout:

```json
{
  "logger": "http.log.access.log0",
  "msg": "handled request",
  "method": "GET",
  "path": "/api/tracks/123",
  "status": 200,
  "duration": 0.012,
  "size": 4310,
  "client": "cli"
}
```

`duration` is seconds, `size` is response bytes, and `client` is the caller's
`X-Groovenet-Client` header (`cli`, `mcp`, `worker`, empty for the web app).
The query string, cookies, authorization headers and response headers are
never logged. The proxy's own liveness probe is skipped. A stack without the
blue/green overlay (dev, worktrees) has no proxy and so no access log.

If your Alloy ships container stdout to Loki, import
`scripts/grafana/inbound-hotspots.json` into Grafana (Dashboards → Import) and
pick your Loki datasource. If the dashboard is empty, set its **Proxy log
stream** variable to the label matchers Alloy gives the proxy container
(default `container=~".*proxy.*"`). It shows requests per second by caller, the
busiest endpoints, the slowest endpoints by p95, server errors, and the largest
responses, each split by caller (`web`, `cli`, `mcp`, `pipeline`).

Paths are grouped into route templates in LogQL, so `/api/tracks/123` and
`/api/playlists/<uuid>/items` become `/api/tracks/:id` and
`/api/playlists/:id/items`. Only numeric and UUID segments collapse; a route
keyed by a slug (an artist or album slug) shows one row per slug. If that
proves noisy, the follow-up is a route-handler wrapper that logs the matched
template from the app.

Inbound counts are not added to `api_usage_hourly`: the rollup is for calls to
outside providers, and the log already answers the inbound questions. Loki's
retention bounds how far back the dashboard looks.
