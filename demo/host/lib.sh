#!/usr/bin/env bash
# Shared by the demo server's scripts (#1657). Source it; it does nothing on its own.
#
# The one rule: these scripts only ever act on the demo install's own compose project, and only on
# a host that was set up as the demo. demo_guard checks that before anything destructive runs, so a
# copy of the timer on the wrong machine (prod, a worktree, a laptop) refuses instead of wiping it.
# The project name is fixed here on purpose: it is not read from the environment or .env.

DEMO_PROJECT="groovenet-demo"
DEMO_DIR="${DEMO_DIR:-/srv/groovenet-demo}"
DEMO_SEED="${DEMO_SEED:-/srv/groovenet-demo-seed}"
DEMO_STATE="${DEMO_STATE:-/var/lib/groovenet-demo}"
DEMO_MACHINE_ID_FILE="${DEMO_MACHINE_ID_FILE:-/etc/machine-id}"
DEMO_MARKER=".groovenet-demo"

# Settings a demo install must have, and credentials it must not hold.
DEMO_REQUIRED_ENV=("AUTH_REQUIRE_TOKENS=true" "AUTH_PROFILE_PICKER=false")
DEMO_FORBIDDEN_ENV=(DISCOGS_USER_TOKEN DISCOGS_USERNAME OPENAI_API_KEY YOUTUBE_API_KEY
  APPLE_MUSIC_TEAM_ID APPLE_MUSIC_KEY_ID APPLE_MUSIC_PRIVATE_KEY
  APNS_TEAM_ID APNS_KEY_ID APNS_KEY APNS_TOPIC GROOVENET_TOKEN PLAYER_API_KEY)

die() { printf 'demo: %s\n' "$*" >&2; exit 1; }
log() { printf '%s demo: %s\n' "$(date -u +%H:%M:%S)" "$*"; }

# KEY's value from an env file, without surrounding quotes. Last one wins; empty if unset.
env_get() {
  [[ -f "$1" ]] || return 0
  sed -n "s/^$2=//p" "$1" | tail -n 1 | sed -e "s/^'\(.*\)'\$/\1/" -e 's/^"\(.*\)"$/\1/'
}

# Set KEY=VALUE in an env file (replace the last assignment, or append).
env_set() {
  local file="$1" key="$2" value="$3" tmp
  tmp="$(mktemp)"
  if grep -q "^$key=" "$file"; then
    awk -v k="$key" -v v="$value" 'BEGIN{FS=OFS="="} $1==k{$0=k"="v} {print}' "$file" >"$tmp"
  else
    cat "$file" >"$tmp"
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
  fi
  cat "$tmp" >"$file"
  rm -f "$tmp"
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi
}

# A hash of this machine's id, so a marker copied to another host does not match.
machine_fingerprint() {
  [[ -r "$DEMO_MACHINE_ID_FILE" ]] || die "cannot read $DEMO_MACHINE_ID_FILE, so this host cannot be identified"
  sha256_of <"$DEMO_MACHINE_ID_FILE"
}

# Every compose project with a running container on this host, one per line.
running_projects() {
  docker ps --format '{{.Label "com.docker.compose.project"}}' | sed '/^$/d' | sort -u
}

# Refuses (exits) unless this is the demo install on the demo host.
demo_guard() {
  local marker="$DEMO_DIR/$DEMO_MARKER" env="$DEMO_DIR/.env" line key bad
  [[ -d "$DEMO_DIR" ]] || die "refusing: $DEMO_DIR does not exist"
  [[ -f "$marker" ]] || die "refusing: $marker is missing, so $DEMO_DIR was not set up as the demo (run configure.sh)"
  [[ "$(env_get "$marker" project)" == "$DEMO_PROJECT" ]] || die "refusing: $marker does not name project $DEMO_PROJECT"
  [[ "$(env_get "$marker" host)" == "$(machine_fingerprint)" ]] || die "refusing: $marker was written on a different machine"
  [[ -f "$env" ]] || die "refusing: $env is missing"
  [[ "$(env_get "$env" COMPOSE_PROJECT_NAME)" == "$DEMO_PROJECT" ]] || die "refusing: COMPOSE_PROJECT_NAME in $env is not $DEMO_PROJECT"
  for line in "${DEMO_REQUIRED_ENV[@]}"; do
    [[ "$(env_get "$env" "${line%%=*}")" == "${line#*=}" ]] || die "refusing: $env must set $line"
  done
  [[ -z "$(env_get "$env" COMPOSE_PROFILES)" ]] || die "refusing: the demo runs no optional service profiles (COMPOSE_PROFILES is set)"
  bad=""
  for key in "${DEMO_FORBIDDEN_ENV[@]}"; do
    [[ -z "$(env_get "$env" "$key")" ]] || bad="$bad $key"
  done
  [[ -z "$bad" ]] || die "refusing: the demo holds no credentials, but $env sets:$bad"
  # Nothing else may run on this host: a second compose project means this is not a demo-only box.
  local others
  others="$(running_projects | grep -vx "$DEMO_PROJECT" || true)"
  [[ -z "$others" ]] || die "refusing: other compose projects are running on this host: $(echo "$others" | tr '\n' ' ')"
}

# docker compose pinned to the demo project and directory. Nothing else is ever named.
dc() { docker compose --project-name "$DEMO_PROJECT" --project-directory "$DEMO_DIR" "$@"; }

# psql inside the demo database container (reads SQL on stdin or from -c).
demo_psql() {
  dc exec -T db sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -U "${POSTGRES_USER:-djplaylist}" -d "${POSTGRES_DB:-djplaylist}" -v ON_ERROR_STOP=1 -q -At "$@"' sh "$@"
}

app_port() { env_get "$DEMO_DIR/.env" APP_PORT | sed 's/^$/3000/'; }
