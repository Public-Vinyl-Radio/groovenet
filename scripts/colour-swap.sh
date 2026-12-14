#!/bin/sh
# Blue/green app swap behind the in-stack proxy (#1477).
#
#   colour-swap.sh [--state FILE] [--up-args "ARGS"] [--skip SERVICE]... -- COMPOSE_COMMAND...
#
# COMPOSE_COMMAND is the whole compose invocation, files and project included,
# e.g. `docker compose -p dj-playlist -f docker-compose.yml -f
# docker-compose.bluegreen.yml -f docker-compose.prod.yml`. It must load
# docker-compose.bluegreen.yml, which defines `proxy`, `app-blue` and
# `app-green` (and turns the old single `app` into a profile-gated service).
#
# What it does, in order:
#   1. Finds the live colour: the one running, or the one recorded in --state
#      when both run (an interrupted swap). The other colour is the target.
#   2. Starts the target and the proxy. Compose starts their dependencies too;
#      migrations have already run, so `migrate` finds nothing to apply.
#   3. Waits until the target answers /api/health. If it never does, it stops
#      the target and exits 1: the live colour keeps serving, nothing changed.
#   4. Checks that the proxy answers /api/health (else it stops the target and
#      exits 1, as in 3), waits for the proxy's own health check to see the
#      target, then stops the old colour. The app finishes its open responses on SIGTERM, for up to
#      APP_DRAIN_SECONDS (the colours' stop_grace_period); the proxy sends new
#      requests to the target meanwhile.
#   5. Runs `up -d --remove-orphans` for the rest of the stack, and records the
#      target in --state so the next swap picks the other colour. Each --skip
#      service is left out of that `up`, so compose neither recreates nor
#      restarts it.
#
# First run on a stack from before the proxy: the old `app` container is still
# serving. It is retired like an old colour, after the target is healthy. Where
# that old container publishes the port the proxy needs (installer stacks), the
# proxy can only bind it once the old container is gone: one short gap, about a
# second, once. Where nothing is published (production, behind the host's
# Caddy), the proxy starts first and there is no gap.
#
# POSIX sh: the installer runs it with dash. Knobs (environment):
#   APP_HEALTH_TIMEOUT     seconds to wait for the target to be healthy (180)
#   PROXY_SETTLE_SECONDS   seconds for the proxy to see the target (5)
#   APP_DRAIN_SECONDS      drain period for the retired pre-proxy app (300)
#   COLOUR_SWAP_SLEEP      sleep command, replaced by the tests (sleep)
set -eu

STATE_FILE=""
UP_ARGS=""
SKIP=""
while [ $# -gt 0 ]; do
  case $1 in
    --state)
      STATE_FILE=$2
      shift 2
      ;;
    --up-args)
      UP_ARGS=$2
      shift 2
      ;;
    --skip)
      SKIP="$SKIP $2"
      shift 2
      ;;
    --)
      shift
      break
      ;;
    *)
      echo "colour-swap: unknown option $1" >&2
      exit 2
      ;;
  esac
done
[ $# -gt 0 ] || {
  echo "usage: colour-swap.sh [--state FILE] [--up-args ARGS] [--skip SERVICE]... -- COMPOSE_COMMAND..." >&2
  exit 2
}

HEALTH_TIMEOUT=${APP_HEALTH_TIMEOUT:-180}
SETTLE=${PROXY_SETTLE_SECONDS:-5}
DRAIN=${APP_DRAIN_SECONDS:-300}
SLEEP=${COLOUR_SWAP_SLEEP:-sleep}

# The compose command, quoted once so every call below can reuse it.
quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
DC=""
for arg in "$@"; do DC="$DC $(quote "$arg")"; done
dc() { eval "$DC \"\$@\""; }

log() { printf '==> %s\n' "$*"; }
other() { if [ "$1" = blue ]; then echo green; else echo blue; fi; }
running() { [ -n "$(dc ps --status running -q "$1" 2>/dev/null)" ]; }

recorded=""
if [ -n "$STATE_FILE" ] && [ -f "$STATE_FILE" ]; then
  recorded=$(tr -d '[:space:]' <"$STATE_FILE")
  case $recorded in blue | green) ;; *) recorded="" ;; esac
fi

legacy=no
running app && legacy=yes
blue_up=no
green_up=no
running app-blue && blue_up=yes
running app-green && green_up=yes

if [ "$blue_up" = yes ] && [ "$green_up" = yes ]; then
  live=${recorded:-blue}
elif [ "$blue_up" = yes ]; then
  live=blue
elif [ "$green_up" = yes ]; then
  live=green
else
  live=""
fi
if [ -n "$live" ]; then
  target=$(other "$live")
elif [ -n "$recorded" ]; then
  target=$(other "$recorded")
else
  target=blue
fi

if [ "$legacy" = yes ]; then
  serving="the pre-proxy app container"
elif [ -n "$live" ]; then
  serving="app-$live"
else
  serving="nothing"
fi
log "Live: $serving; starting app-$target"

# An old app that publishes port 3000 (installer stacks) holds the port the
# proxy binds, so the proxy can only start once that app is retired.
late_proxy=no
if [ "$legacy" = yes ] && dc port app 3000 >/dev/null 2>&1; then
  late_proxy=yes
  log "The old app publishes the port the proxy takes over; expect a gap of about a second"
  dc up -d "app-$target"
else
  dc up -d proxy "app-$target"
fi

# Through the proxy, so a proxy that cannot serve stops the deploy before the
# old app is touched.
proxy_probe() { dc exec -T proxy wget -q -O /dev/null http://127.0.0.1:3000/api/health >/dev/null 2>&1; }
wait_for_proxy() {
  _waited=0
  until proxy_probe; do
    [ "$_waited" -lt "$HEALTH_TIMEOUT" ] || return 1
    $SLEEP 2
    _waited=$((_waited + 2))
  done
}

log "Waiting for app-$target to pass /api/health (up to ${HEALTH_TIMEOUT}s)"
probe="fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
waited=0
until dc exec -T "app-$target" node -e "$probe" >/dev/null 2>&1; do
  if [ "$waited" -ge "$HEALTH_TIMEOUT" ]; then
    echo "ERROR: app-$target did not become healthy within ${HEALTH_TIMEOUT}s. Recent logs:" >&2
    dc logs --tail 80 "app-$target" >&2 || true
    dc stop "app-$target" >/dev/null 2>&1 || true
    echo "ERROR: deploy stopped; $serving is still serving." >&2
    exit 1
  fi
  $SLEEP 2
  waited=$((waited + 2))
done

if [ "$late_proxy" = no ] && ! wait_for_proxy; then
  echo "ERROR: the proxy does not answer /api/health. Recent logs:" >&2
  dc logs --tail 80 proxy >&2 || true
  dc stop "app-$target" >/dev/null 2>&1 || true
  echo "ERROR: deploy stopped; $serving is still serving." >&2
  exit 1
fi

# The proxy checks /api/health every 2s; give it time to mark the target up
# before the old colour stops taking new requests.
$SLEEP "$SETTLE"

if [ "$legacy" = yes ]; then
  log "Retiring the pre-proxy app container (drains for up to ${DRAIN}s)"
  dc stop -t "$DRAIN" app
  dc rm -f app
  if [ "$late_proxy" = yes ]; then
    dc up -d --no-deps proxy
    if ! wait_for_proxy; then
      dc logs --tail 80 proxy >&2 || true
      echo "ERROR: the proxy did not come up after the old app was retired; nothing is serving." >&2
      echo "ERROR: install the previous release again to restore the single app." >&2
      exit 1
    fi
  fi
fi
if [ -n "$live" ]; then
  log "Retiring app-$live (drains open responses, up to its stop_grace_period)"
  dc stop "app-$live"
  dc rm -f "app-$live"
fi

# app-green is profile-gated, so a plain `up` leaves it alone; app-blue is not,
# so it is scaled to zero while green is live.
scale=""
[ "$target" = green ] && scale="--scale app-blue=0"
# --skip leaves a service exactly as it is (the player worker, #1513): compose
# has no per-service "do not recreate", so name every other service instead.
# The app colours are handled above and never named here.
services=""
if [ -n "$SKIP" ]; then
  all=$(dc config --services 2>/dev/null) || all=""
  if [ -n "$all" ]; then
    for svc in $all; do
      case " $SKIP app-blue app-green " in
        *" $svc "*) ;;
        *) services="$services $svc" ;;
      esac
    done
  else
    log "WARNING: could not list services; not skipping${SKIP}"
  fi
fi
log "Starting the rest of the stack"
# shellcheck disable=SC2086 # UP_ARGS, scale and services are word lists on purpose
dc up -d --remove-orphans $scale $UP_ARGS $services

if [ -n "$STATE_FILE" ]; then
  printf '%s\n' "$target" >"$STATE_FILE"
fi
log "app-$target is live"
