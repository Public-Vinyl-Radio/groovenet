#!/usr/bin/env bash
# Puts the demo install back to the sample library in the seed bundle (#1657): the database, the
# audio and the covers. Used for the first load and by the nightly reset. It refuses anything that is
# not the demo install (lib.sh), and keeps the reviewer tokens that are active, so a reset does not
# sign the App Review session out.
#
#   demo/host/restore.sh [--bundle DIR]      default DIR: $DEMO_SEED
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

BUNDLE="$DEMO_SEED"
[[ "${1:-}" == --bundle ]] && BUNDLE="${2:?--bundle needs a directory}"

demo_guard
[[ -s "$BUNDLE/db.dump" && "$(head -c 5 "$BUNDLE/db.dump")" == PGDMP ]] || die "$BUNDLE/db.dump is missing or not a pg_dump archive"
[[ -d "$BUNDLE/audio" && -d "$BUNDLE/covers" && -f "$BUNDLE/bundle.json" ]] || die "$BUNDLE is not a seed bundle (needs audio/, covers/, bundle.json)"

mkdir -p "$DEMO_STATE"
exec 9>"$DEMO_STATE/reset.lock"
flock -n 9 || die "another reset is running"

# Which app colours are up now: an upgrade may have moved the live one to app-green.
colours="$(dc ps --status running --services 2>/dev/null | grep -E '^app-(blue|green)$' || true)"
[[ -n "$colours" ]] || colours="app-blue"
log "restoring from $BUNDLE (app: $(echo "$colours" | tr '\n' ' '))"

dc up -d --wait db redis >/dev/null
tokens="$DEMO_STATE/tokens.copy"
( umask 077
  demo_psql -c "\\copy (SELECT * FROM api_tokens WHERE revoked_at IS NULL) TO STDOUT" >"$tokens" 2>/dev/null || : >"$tokens" )

# The app must not write while its database is replaced.
# shellcheck disable=SC2086
dc stop $colours >/dev/null

dc exec -T db sh -c 'set -eu
export PGPASSWORD="$POSTGRES_PASSWORD"
psql -U "${POSTGRES_USER:-djplaylist}" -d "${POSTGRES_DB:-djplaylist}" -v ON_ERROR_STOP=1 -q -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"
pg_restore -U "${POSTGRES_USER:-djplaylist}" -d "${POSTGRES_DB:-djplaylist}" --single-transaction --exit-on-error --no-owner --no-acl' <"$BUNDLE/db.dump"

if [[ -s "$tokens" ]]; then
  { printf 'CREATE TEMP TABLE kept (LIKE api_tokens);\n\\copy kept FROM STDIN\n'
    cat "$tokens"
    printf '\\.\nINSERT INTO api_tokens SELECT * FROM kept WHERE user_id IN (SELECT id FROM users) ON CONFLICT DO NOTHING;\n'
  } | demo_psql >/dev/null
  log "kept $(wc -l <"$tokens" | tr -d ' ') active reviewer token(s)"
fi
rm -f "$tokens"
dc exec -T redis redis-cli FLUSHALL >/dev/null

# Audio and covers: replaced only when their file lists differ from the bundle's.
# shellcheck disable=SC2016  # the script is for the container's shell
dc run --rm --no-deps -T -v "$BUNDLE:/seed:ro" --entrypoint sh app-blue -c '
set -eu
sig() { find "$1" -type f -printf "%P %s\n" | sort | sha256sum | cut -d" " -f1; }
sync_dir() {
  if [ "$(sig "$1")" = "$(sig "$2")" ]; then echo "$3 unchanged"; return; fi
  find "$2" -mindepth 1 -delete
  cp -a "$1"/. "$2"/
  echo "$3 restored"
}
sync_dir /seed/audio /app/audio audio
sync_dir /seed/covers /app/public/uploads/album-covers covers'

# shellcheck disable=SC2086
dc up -d --wait $colours >/dev/null
date -u +%s >"$DEMO_STATE/last-reset"
log "restore finished"
