#!/usr/bin/env bash
# Reviewer tokens for the demo (#1657), made straight in the demo database so no owner session is
# needed (the owner cannot sign in to a server with the picker off). A token belongs to the Demo
# profile, a regular household profile, never the owner. The secret is printed once.
#
#   demo/host/token.sh create "App Review 1.4 (2027-01-20)"   [--scope read|write]   default: write
#   demo/host/token.sh list
#   demo/host/token.sh revoke <name-or-id>
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
demo_guard

sql_quote() { printf "%s" "$1" | sed "s/'/''/g"; }

case "${1:-}" in
  create)
    name="${2:?usage: token.sh create NAME [--scope read|write]}"
    scope="write"
    [[ "${3:-}" == --scope ]] && scope="${4:?--scope needs read or write}"
    [[ "$scope" == read || "$scope" == write ]] || die "scope must be read or write"
    secret="$(openssl rand 32 | openssl base64 -A | tr '+/' '-_' | tr -d '=')"
    hash="$(printf '%s' "$secret" | sha256_of)"
    n="$(demo_psql -c "SELECT count(*) FROM users WHERE name = 'Demo' AND NOT is_owner")"
    [[ "$n" == 1 ]] || die "expected exactly one non-owner profile named Demo, found $n"
    demo_psql -c "INSERT INTO api_tokens (user_id, name, scope, token_hash)
      SELECT id, '$(sql_quote "$name")', '$scope', '$hash' FROM users WHERE name = 'Demo' AND NOT is_owner" >/dev/null
    printf 'Token for review notes (shown once, store it now):\n%s\n' "$secret"
    ;;
  list)
    demo_psql -F '  ' -c "SELECT t.id, t.name, t.scope, t.created_at::date, COALESCE(t.last_used_at::text,'never'), CASE WHEN t.revoked_at IS NULL THEN 'active' ELSE 'revoked' END FROM api_tokens t ORDER BY t.created_at"
    ;;
  revoke)
    who="${2:?usage: token.sh revoke NAME-OR-ID}"
    q="$(sql_quote "$who")"
    n="$(demo_psql -c "UPDATE api_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND (id::text = '$q' OR name = '$q') RETURNING 1" | grep -c 1 || true)"
    [[ "$n" -ge 1 ]] || die "no active token named or numbered '$who'"
    log "revoked $n token(s)"
    ;;
  *) sed -n '2,10p' "$0" >&2; exit 2 ;;
esac
