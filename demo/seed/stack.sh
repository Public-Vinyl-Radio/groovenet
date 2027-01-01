#!/usr/bin/env bash
# The throwaway stack the demo library is built in (#1657): published release images, an empty
# database, its own audio and cover volumes, Essentia for the analysis. It shares nothing with
# any other stack, and every command here is pinned to the one compose project below.
#
#   demo/seed/stack.sh up            start it (pulls images on the first run)
#   demo/seed/stack.sh url           print the app URL
#   demo/seed/stack.sh export DIR    write DIR/db.dump, DIR/audio and DIR/covers
#   demo/seed/stack.sh down          stop it and DELETE its volumes
#
# Environment: IMAGE_TAG (default: the latest release in bundle.env's style, v0.4.13),
# BUILD_APP_PORT (default 38500), DOCKER_CONTEXT as usual.
set -euo pipefail

PROJECT=groovenet-demo-build
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
STATE="$REPO/demo/.build"
ENVFILE="$STATE/env"
FILES=(-f docker-compose.yml -f docker-compose.bluegreen.yml -f docker-compose.images.yml -f docker-compose.local.yml -f demo/seed/build.override.yml)

dc() { (cd "$REPO" && docker compose -p "$PROJECT" --project-directory "$REPO" --env-file "$ENVFILE" "${FILES[@]}" "$@"); }

write_env() {
  mkdir -p "$STATE"
  [[ -f "$ENVFILE" ]] && return 0
  (
    umask 077
    cat >"$ENVFILE" <<ENV
COMPOSE_PROJECT_NAME=$PROJECT
COMPOSE_PROFILES=analysis
IMAGE_TAG=${IMAGE_TAG:-v0.4.13}
APP_PORT=${BUILD_APP_PORT:-38500}
POSTGRES_PASSWORD=$(openssl rand -hex 16)
AUTH_REQUIRE_TOKENS=false
RATE_LIMIT_DISABLED=true
ENV
  )
}

case "${1:-}" in
  up)
    write_env
    dc up -d --wait db redis
    dc up -d --wait app-blue proxy essentia
    echo "Build stack is up: $(basename "$0") url"
    ;;
  url) echo "http://127.0.0.1:$(grep '^APP_PORT=' "$ENVFILE" | cut -d= -f2)" ;;
  export)
    out="${2:?usage: stack.sh export DIR}"
    mkdir -p "$out/audio" "$out/covers"
    dc exec -T db sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -U "${POSTGRES_USER:-djplaylist}" -d "${POSTGRES_DB:-djplaylist}" --format=custom --no-owner --no-acl' >"$out/db.dump"
    [[ "$(head -c 5 "$out/db.dump")" == PGDMP ]] || { echo "pg_dump did not produce an archive" >&2; exit 1; }
    cid="$(dc ps -q app-blue | head -n1)"
    [[ -n "$cid" ]] || { echo "the build app is not running" >&2; exit 1; }
    docker cp "$cid:/app/audio/." "$out/audio"
    docker cp "$cid:/app/public/uploads/album-covers/." "$out/covers"
    du -sh "$out"/* >&2
    ;;
  down)
    dc down -v
    rm -rf "$STATE"
    ;;
  *) sed -n '2,13p' "$0" >&2; exit 2 ;;
esac
