#!/usr/bin/env bash
# Zero-downtime swap test (#1477): a long response through `proxy` survives
# blue/green swaps, and no request fails while they happen.
#
#   RUN_BLUEGREEN_TESTS=1 scripts/bluegreen-swap-test.sh [TAG]     (just bluegreen-test)
#
# TAG is a published webapp image tag (vX.Y.Z or sha-<short>); default: the
# newest vX.Y.Z tag in this checkout. It runs the installer's stack (base,
# blue/green, images and local overlays) in a throwaway Compose project of its
# own, then:
#   1. starts the pre-proxy single `app`, as a stack from before #1477 has it;
#   2. runs scripts/colour-swap.sh: blue starts, the old app is retired;
#   3. opens a rate-limited download of a large static file through the proxy,
#      swaps to green while it runs, then does the same swapping back to blue;
#   4. polls /api/health through the proxy every 250 ms the whole time.
#   5. queues two download jobs for a stand-in provider (#1677), leases one,
#      swaps again, and checks the lease and the queue both survived: the new
#      colour renews the lease and hands over the job that was still waiting.
# It passes when every download completes byte for byte, every poll got a 200,
# exactly one colour runs after each swap, and no provider job is lost. Everything it creates is removed
# on exit. It never touches the `dj-playlist` project or any other project.
#
# Environment: BLUEGREEN_TEST_STREAM_SECONDS (how long each download lasts, 30),
# KEEP_STACK=1 (leave the project up to inspect).
set -euo pipefail

if [[ "${RUN_BLUEGREEN_TESTS:-}" != 1 ]]; then
  echo "skipped: set RUN_BLUEGREEN_TESTS=1 (or run just bluegreen-test)"
  exit 0
fi

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tag="${1:-$(git -C "$repo_root" describe --tags --abbrev=0 --match 'v[0-9]*.[0-9]*.[0-9]*')}"
stream_seconds="${BLUEGREEN_TEST_STREAM_SECONDS:-30}"

die() {
  echo "FAIL: $*" >&2
  exit 1
}
step() { printf '\n==> %s\n' "$*"; }
ok() { printf '    ok: %s\n' "$*"; }

project="gn-bluegreen-test-$(openssl rand -hex 3)"
[[ "$project" != "dj-playlist" ]] || die "refusing to use the production project name"
port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
work="$(mktemp -d "${TMPDIR:-/tmp}/groovenet-bluegreen.XXXXXX")"

{
  echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
  echo "APP_PORT=$port"
  echo "IMAGE_TAG=$tag"
  # Long enough that a stopping colour outlives each download.
  echo "APP_DRAIN_SECONDS=$((stream_seconds * 4))"
} >"$work/.env"

files=(-f docker-compose.yml -f docker-compose.bluegreen.yml -f docker-compose.images.yml -f docker-compose.local.yml)
# The images are amd64 only; an ARM host runs the app under emulation.
if [[ "$(uname -m)" =~ ^(arm64|aarch64)$ ]]; then
  printf 'services:\n' >"$work/platform.yml"
  for s in app app-blue app-green migrate; do printf '  %s:\n    platform: linux/amd64\n' "$s" >>"$work/platform.yml"; done
  files+=(-f "$work/platform.yml")
fi
compose=(docker compose --project-directory "$repo_root" --env-file "$work/.env" -p "$project" "${files[@]}")
dc() { "${compose[@]}" "$@"; }

poller_pid=""
cleanup() {
  local status=$?
  [[ -z "$poller_pid" ]] || kill "$poller_pid" 2>/dev/null || true
  if [[ $status -ne 0 ]]; then
    dc logs --no-color --tail 60 proxy app app-blue app-green >&2 2>/dev/null || true
  fi
  if [[ "${KEEP_STACK:-}" == 1 ]]; then
    echo "Kept: ${compose[*]} --profile '*' down -v --remove-orphans && rm -rf $work" >&2
  else
    dc --profile '*' down -v --remove-orphans >/dev/null 2>&1 || true
    rm -rf "$work"
  fi
  exit "$status"
}
trap cleanup EXIT

base="http://127.0.0.1:$port"
swap() {
  APP_HEALTH_TIMEOUT=300 sh "$repo_root/scripts/colour-swap.sh" --state "$work/live" -- "${compose[@]}"
}
running_services() { dc ps --services --status running | sort | tr '\n' ' '; }

step "Pre-proxy stack: the single app on $tag ($project)"
dc --profile legacy-app up -d --quiet-pull app >/dev/null
for _ in $(seq 1 150); do
  dc exec -T app node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1 && break
  sleep 2
done
ok "the old app is up"

step "First swap: the old app hands over to blue"
swap
[[ "$(cat "$work/live")" == blue ]] || die "expected blue to be recorded live"
[[ -z "$(dc ps -a -q app)" ]] || die "the pre-proxy app container is still there"
[[ "$(running_services)" == "app-blue db proxy redis " ]] || die "unexpected services: $(running_services)"
curl -fsS "$base/api/health" >/dev/null || die "no health through the proxy"
ok "blue serves through the proxy; the old app is gone"

# Access log (#1523): one JSON line per request, with the caller and the path
# but no query string, cookie or authorization header; the proxy's own
# liveness probe is not logged.
step "Proxy access log"
curl -fsS -o /dev/null -H 'X-Groovenet-Client: cli' -H 'Cookie: sid=cookie-secret' \
  -H 'Authorization: Bearer token-secret' "$base/api/health?token=query-secret"
curl -fsS -o /dev/null "$base/.proxy/health"
proxy_log="$(dc logs --no-color --no-log-prefix proxy)"
line="$(grep '"http.log.access' <<<"$proxy_log" | grep '"path":"/api/health"' | grep '"client":"cli"' | tail -n 1 || true)"
[[ -n "$line" ]] || die "no JSON access line with client cli for /api/health in the proxy log"
python3 - "$line" <<'PY' || die "the access log line is malformed"
import json, sys
e = json.loads(sys.argv[1])
for key in ("method", "path", "status", "duration", "size", "client"):
    assert key in e, f"missing {key}: {e}"
assert e["method"] == "GET" and e["status"] == 200 and e["client"] == "cli", e
PY
for secret in cookie-secret token-secret query-secret; do
  ! grep -q "$secret" <<<"$proxy_log" || die "$secret reached the proxy log"
done
! grep -q '"/.proxy/health"' <<<"$proxy_log" || die "the proxy liveness probe is being logged"
ok "JSON access lines carry method, path, status, duration, size and client, and no secrets"

# A large static file, served by the app itself, is the long response.
# The server's working directory nests the app one level down (see the Dockerfile).
file="$(dc exec -T app-blue sh -c 'cd my-collection-search/public && find . -type f -size +1500k | head -n 1' | tr -d '\r')"
[[ -n "$file" ]] || die "found no large static file in the image to stream"
url="$base/${file#./}"
curl -fsS -o "$work/reference.bin" "$url" || die "could not fetch $url"
size="$(wc -c <"$work/reference.bin" | tr -d ' ')"
rate=$((size / stream_seconds))
((rate > 1024)) || rate=1024
ok "streaming ${file#./} ($size bytes) at $rate B/s, about ${stream_seconds}s per download"

: >"$work/polls"
(
  while [[ ! -f "$work/stop-polling" ]]; do
    curl -s -o /dev/null --max-time 5 -w '%{http_code}\n' "$base/api/health" >>"$work/polls" || echo "000" >>"$work/polls"
    sleep 0.25
  done
) &
poller_pid=$!

swap_during_stream() {
  local to="$1" n="$2"
  step "Swap to $to while a download is open"
  curl -sS --limit-rate "$rate" -o "$work/stream-$n.bin" -w '%{http_code}' "$url" >"$work/stream-$n.code" 2>"$work/stream-$n.err" &
  local stream_pid=$!
  sleep 3
  swap
  wait "$stream_pid" || die "the download through the proxy failed: $(cat "$work/stream-$n.err")"
  [[ "$(cat "$work/stream-$n.code")" == 200 ]] || die "the download answered $(cat "$work/stream-$n.code")"
  cmp -s "$work/reference.bin" "$work/stream-$n.bin" || die "the download was cut short or corrupted ($(wc -c <"$work/stream-$n.bin") of $size bytes)"
  ok "the open download finished intact"
  [[ "$(cat "$work/live")" == "$to" ]] || die "expected $to to be recorded live"
  [[ "$(running_services)" == "app-$to db proxy redis " ]] || die "unexpected services: $(running_services)"
  ok "only app-$to runs"
}
swap_during_stream green 1
swap_during_stream blue 2

# Provider queues (#1677, design 8): jobs live in Redis, claimed over REST with a lease, so
# either colour can serve them. A stand-in provider claims one job before the swap and the
# other after it. Images from before provider queues have no such route; the step says so.
json_field() { python3 -c 'import json, sys; print(json.load(sys.stdin)[sys.argv[1]])' "$1"; }
post_json() { curl -sS --max-time 20 -X POST -H 'Content-Type: application/json' -d "${2:-}" "$base$1"; }
code_of() { curl -s -o /dev/null --max-time 20 -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d "$2" "$base$1"; }
provider_queue_survives_swap() {
  local to="$1"
  step "Provider queue across a swap to $to"
  if [[ "$(curl -s -o /dev/null -w '%{http_code}' "$base/api/providers")" != 200 ]]; then
    ok "skipped: $tag has no provider queues"
    return
  fi
  local heartbeat='{"contract":1,"id":"swap-test","name":"Swap test","version":"1.0.0","kind":"fetch","accepts":[{"link_kind":"youtube"}],"scopes":["track"],"capabilities":{"match":false,"lossless":false,"formats":["m4a"],"needs_credentials":false,"max_concurrency":1},"health":{"state":"ok"}}'
  [[ "$(curl -s -o /dev/null -w '%{http_code}' -X PUT -H 'Content-Type: application/json' -d "$heartbeat" "$base/api/providers/swap-test")" == 200 ]] || die "the stand-in provider could not register"
  # A provider is routed to once it has asked for a job.
  [[ "$(code_of /api/providers/swap-test/jobs/next?wait=0 '')" == 204 ]] || die "expected no job on an empty queue"

  local leased queued
  leased="$(post_json /api/tracks/analyze-async '{"track_id":"swap-leased","friend_id":1,"youtube_url":"https://youtu.be/swap-leased"}' | json_field jobId)"
  [[ "$(post_json '/api/providers/swap-test/jobs/next?wait=0' | json_field job_id)" == "$leased" ]] || die "the first job was not leased"
  queued="$(post_json /api/tracks/analyze-async '{"track_id":"swap-queued","friend_id":1,"youtube_url":"https://youtu.be/swap-queued"}' | json_field jobId)"
  ok "one job leased and one waiting, on the old colour"

  swap
  [[ "$(cat "$work/live")" == "$to" ]] || die "expected $to to be recorded live"

  [[ "$(code_of "/api/provider-jobs/$leased/progress" '{"progress":50}')" == 200 ]] || die "the new colour did not renew the lease the old one granted"
  [[ "$(post_json '/api/providers/swap-test/jobs/next?wait=0' | json_field job_id)" == "$queued" ]] || die "the waiting job was lost in the swap"
  ok "the lease survived and the new colour handed over the waiting job"

  local failure='{"status":"failed","files":[],"error":{"code":"not_found","message":"swap test","retryable":false}}'
  for job in "$leased" "$queued"; do
    [[ "$(post_json "/api/provider-jobs/$job/result" "$failure" | json_field outcome)" == failed ]] || die "job $job did not end as failed"
    [[ "$(curl -fsS "$base/api/jobs/$job" | python3 -c 'import json, sys; print(json.load(sys.stdin)["state"])')" == failed ]] || die "job $job is not recorded as failed"
  done
  [[ "$(code_of /api/providers/swap-test/jobs/next?wait=0 '')" == 204 ]] || die "a job is still queued after both were reported"
  ok "both jobs were reported on the new colour and none was lost"
  [[ "$(running_services)" == "app-$to db proxy redis " ]] || die "unexpected services: $(running_services)"
}
provider_queue_survives_swap green

touch "$work/stop-polling"
wait "$poller_pid" || true
poller_pid=""
polls="$(wc -l <"$work/polls" | tr -d ' ')"
failed="$(grep -vc '^200$' "$work/polls" || true)"
((polls > 0)) || die "the health poller recorded nothing"
((failed == 0)) || die "$failed of $polls health requests through the proxy failed during the swaps: $(sort "$work/polls" | uniq -c | tr '\n' ' ')"
ok "$polls health requests through the proxy, all 200"

printf '\nPASS: open responses survived blue/green swaps and no request failed (%s)\n' "$tag"
