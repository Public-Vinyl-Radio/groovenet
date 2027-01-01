#!/usr/bin/env bash
# Turns a fresh installer-made directory into the demo install (#1657): applies the demo settings to
# its .env, clears every credential, and writes the marker that reset.sh and health.sh insist on.
# Run it once, as root, on the demo box, after install.sh and before the first restore.
#
#   sudo demo/host/configure.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

env="$DEMO_DIR/.env"
[[ -f "$env" ]] || die "$env is missing: run the installer first (see demo/README.md)"
[[ -f "$DEMO_DIR/.groovenet-install" ]] || die "$DEMO_DIR was not made by the installer"
[[ "$(env_get "$env" COMPOSE_PROJECT_NAME)" == "$DEMO_PROJECT" ]] || die "install with --project-name $DEMO_PROJECT (.env names '$(env_get "$env" COMPOSE_PROJECT_NAME)')"

env_set "$env" AUTH_REQUIRE_TOKENS true
env_set "$env" AUTH_PROFILE_PICKER false
env_set "$env" COMPOSE_PROFILES ""
env_set "$env" RATE_LIMIT_DISABLED false
env_set "$env" TRUSTED_PROXY_HOPS 1
for key in "${DEMO_FORBIDDEN_ENV[@]}"; do
  grep -q "^$key=" "$env" && env_set "$env" "$key" ""
done
mkdir -p "$DEMO_STATE"
printf 'project=%s\nhost=%s\nconfigured=%s\n' "$DEMO_PROJECT" "$(machine_fingerprint)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$DEMO_DIR/$DEMO_MARKER"
chmod 600 "$DEMO_DIR/$DEMO_MARKER"
demo_guard
log "configured $DEMO_DIR as the demo install. Restart the stack to apply: cd $DEMO_DIR && docker compose up -d"
