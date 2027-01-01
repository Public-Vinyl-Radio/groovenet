#!/usr/bin/env bash
# Health check for the demo install (#1657). Exits 1 and says why when something is wrong; run it by
# hand or from the timer (groovenet-demo-health). Set HEALTHCHECK_PING_URL to also ping an uptime
# service on success.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

demo_guard
base="http://127.0.0.1:$(app_port)"
fail=0
# ok_if NAME DETAIL COMMAND...: passes when COMMAND succeeds; DETAIL is shown only on failure.
ok_if() {
  local name="$1" detail="$2"
  shift 2
  if "$@"; then log "ok    $name"; else log "FAIL  $name${detail:+: $detail}"; fail=1; fi
}
code() { curl -s -o /dev/null -m 15 -w '%{http_code}' "$@" || true; }
# shellcheck disable=SC2329  # called through ok_if
is() { [[ "$1" == "$2" ]]; }

health="$(curl -s -m 15 "$base/api/health" | tr -d ' ')"
ok_if "app answers /api/health" "$health" is "$health" '{"status":"ok"}'
# Tokens are enforced on every kind of route the iOS app uses, including the tokenless picker.
for path in /api/albums /api/tracks/search "/api/audio?filename=x" /api/profiles; do
  c="$(code "$base$path")"
  ok_if "no token: GET $path is refused" "got $c" is "$c" 401
done
c="$(code -X POST -H 'content-type: application/json' -d '{}' "$base/api/profiles/select")"
ok_if "no token: the profile picker is off" "got $c" is "$c" 401

expect_albums="$(sed -n 's/.*"albums": *\([0-9]*\).*/\1/p' "$DEMO_SEED/bundle.json" | head -n1)"
albums="$(demo_psql -c "SELECT count(*) FROM albums" 2>/dev/null || echo 0)"
ok_if "sample library present" "$albums albums, bundle has ${expect_albums:-?}" test -n "$expect_albums" -a "$albums" -ge "${expect_albums:-999999}"
unplayable="$(demo_psql -c "SELECT count(*) FROM tracks WHERE local_audio_url IS NULL OR local_audio_url = ''" 2>/dev/null || echo 999)"
ok_if "every track has audio" "$unplayable without" is "$unplayable" 0
tokens="$(demo_psql -c "SELECT count(*) FROM api_tokens WHERE revoked_at IS NULL" 2>/dev/null || echo '?')"
log "info  $tokens active token(s)"

last="$(cat "$DEMO_STATE/last-reset" 2>/dev/null || echo 0)"
age=$(( ($(date -u +%s) - last) / 3600 ))
ok_if "reset ran in the last 36 h" "${age} h ago" test "$age" -lt 36
used="$(df --output=pcent "$DEMO_DIR" | tail -n1 | tr -dc 0-9)"
ok_if "disk under 85% full" "${used}% used" test "${used:-100}" -lt 85

if [[ "$fail" == 0 && -n "${HEALTHCHECK_PING_URL:-}" ]]; then curl -fsS -m 10 -o /dev/null "$HEALTHCHECK_PING_URL" || true; fi
exit "$fail"
