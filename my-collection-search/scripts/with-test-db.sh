#!/usr/bin/env bash
# Run a command against a throwaway, migrated pgvector Postgres (#1636), then remove it.
# Sets DATABASE_URL and RUN_DB_TESTS=1 for the command. The port is chosen by Docker,
# so several runs (or a worktree's stack) never collide.
#
#   scripts/with-test-db.sh npm run test:integration -- spin
set -euo pipefail

cd "$(dirname "$0")/.."

name="groovenet-dbtest-$$"
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "→ starting throwaway pgvector ($name)"
docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
  -p 127.0.0.1::5432 pgvector/pgvector:pg15 >/dev/null
port="$(docker port "$name" 5432/tcp | head -n1 | sed 's/.*://')"

# Probe over TCP. On first start the image runs initdb against a temporary server that
# listens on the socket only, then restarts; a socket probe can pass in that window.
ready=""
for _ in $(seq 1 60); do
  if docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
[[ -n "$ready" ]] || { echo "postgres did not become ready" >&2; exit 1; }

export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
export RUN_DB_TESTS=1
npm run migrate -- up
"$@"
