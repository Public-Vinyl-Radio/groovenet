# Throwaway-container integration recipes (migrations, queries and Redis against real
# services). Imported by the root justfile, so recipe names are unchanged. CI runs the
# same suites from test.yml (#1636); a change here needs lint and the parse check (#1046).

# Every database integration test (`*.integration.test.ts`), against a throwaway migrated
# Postgres. The filter goes to Vitest: `just db-test spin`, `just db-test genre album`.
# A new test file is found by its name and needs no recipe, script or workflow step.
db-test *filter:
  {{mise_exec}} ./{{app_dir}}/scripts/with-test-db.sh npm run test:integration -- {{filter}}

# The suites that roll the schema back and migrate it up again (track ratings, playlist
# owners). They run alone, so they stay out of `db-test`.
db-destructive-test *filter:
  {{mise_exec}} ./{{app_dir}}/scripts/with-test-db.sh npm run test:destructive -- {{filter}}

# Verify all migrations apply + roll back + re-apply on a throwaway pgvector db.
migrate-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-migtest-$$"
  port="${MIGRATE_TEST_PORT:-55432}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  # Probe over TCP. On first start the image runs initdb against a temporary
  # server that listens on the socket only, then restarts; a socket probe can
  # pass in that window and the first client gets "Connection terminated
  # unexpectedly". The same applies to every *-test recipe below.
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist" \
    {{mise_exec}} bash ./{{app_dir}}/scripts/migrate-test.sh

# Verify migrate-preflight.sh's pgmigrations backfill against a throwaway postgres.
migrate-preflight-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-preflighttest-$$"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway postgres ($name)"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    pgvector/pgvector:pg15 >/dev/null
  # TCP probe, for the initdb restart window described in migrate-test.
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  # Run inside the db container (it has psql); the host may not.
  docker exec "$name" mkdir -p /work/scripts
  docker cp ./{{app_dir}}/scripts/. "$name:/work/scripts"
  docker cp ./{{app_dir}}/migrations "$name:/work/migrations"
  docker exec -e DATABASE_URL="postgres://djplaylist:test@127.0.0.1:5432/djplaylist" \
    "$name" bash /work/scripts/migrate-preflight-test.sh

# Browser tests for the floating player (Playwright, #484) against this worktree's running dev stack.
# Needs `just worktree-up` first; set E2E_BASE_URL to target another app. Installs Chromium on first use.
player-e2e *args:
  #!/usr/bin/env bash
  set -euo pipefail
  if [[ -z "${E2E_BASE_URL:-}" ]]; then
    env_file="$(ls .worktree/*.env 2>/dev/null | head -n1 || true)"
    port="$( [[ -n "$env_file" ]] && sed -n 's/^APP_PORT=//p' "$env_file" || true )"
    export E2E_BASE_URL="http://127.0.0.1:${port:-3000}"
  fi
  echo "→ player e2e against $E2E_BASE_URL"
  curl -fsS -o /dev/null "$E2E_BASE_URL/settings" || { echo "app not reachable at $E2E_BASE_URL (is the dev stack up?)"; exit 1; }
  {{mise_exec}} npx --prefix {{app_dir}} playwright install chromium
  RUN_E2E_TESTS=1 {{mise_exec}} npm run test:e2e --prefix {{app_dir}} -- {{args}}

# Run the Redis integration tests against a throwaway redis container.
redis-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-redistest-$$"
  port="${REDIS_TEST_PORT:-63799}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway redis ($name) on :$port"
  docker run -d --name "$name" -p "$port:6379" redis:7-alpine >/dev/null
  for i in $(seq 1 30); do
    docker exec "$name" redis-cli ping >/dev/null 2>&1 && break
    sleep 1
  done
  REDIS_URL="redis://localhost:$port" \
    {{mise_exec}} npm run test:redis --prefix {{app_dir}}

# Pulls the published images for TAG (default: newest release) into a throwaway
# Compose project and removes it afterwards (#1477).
# Blue/green swap: a download through the proxy survives two swaps, no request fails.
bluegreen-test tag="":
  RUN_BLUEGREEN_TESTS=1 ./scripts/bluegreen-swap-test.sh {{tag}}
