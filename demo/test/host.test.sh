#!/usr/bin/env bash
# Tests for demo/host (#1657): the guard that keeps the reset away from anything but the demo.
# Uses a fake `docker`, so it needs no Docker and can run anywhere.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
HOST="$HERE/../host"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
pass=0; failed=0
ok() { pass=$((pass + 1)); }
bad() { failed=$((failed + 1)); echo "FAIL: $1"; }
assert_eq() { if [[ "$2" == "$3" ]]; then ok; else bad "$1 (wanted '$2', got '$3')"; fi; }

mkdir -p "$tmp/bin"
cat >"$tmp/bin/docker" <<'FAKE'
#!/usr/bin/env bash
echo "docker $*" >>"$FAKE_DOCKER_LOG"
case "$1" in
  ps) printf '%s' "$FAKE_PROJECTS" ;;
  *) exit 0 ;;
esac
FAKE
chmod +x "$tmp/bin/docker"
export PATH="$tmp/bin:$PATH" FAKE_DOCKER_LOG="$tmp/docker.log"

echo "machine-one" >"$tmp/machine-id"
fp="$(printf 'machine-one\n' | { sha256sum 2>/dev/null || shasum -a 256; } | cut -d' ' -f1)"

# A valid demo install in a fresh directory.
new_demo() {
  d="$tmp/demo-$1"; mkdir -p "$d"
  cat >"$d/.env" <<ENV
COMPOSE_PROJECT_NAME=groovenet-demo
AUTH_REQUIRE_TOKENS=true
AUTH_PROFILE_PICKER=false
COMPOSE_PROFILES=
OPENAI_API_KEY=
ENV
  printf 'project=groovenet-demo\nhost=%s\n' "$fp" >"$d/.groovenet-demo"
  echo "$d"
}
guard() { # guard DIR -> prints refusal text, exit status in $?
  DEMO_DIR="$1" DEMO_MACHINE_ID_FILE="$tmp/machine-id" FAKE_PROJECTS="${FAKE_PROJECTS-groovenet-demo
}" bash -c ". '$HOST/lib.sh'; demo_guard" 2>&1
}

d="$(new_demo good)"
out="$(guard "$d")"; assert_eq "a demo install passes" 0 "$?"
assert_eq "and says nothing" "" "$out"

out="$(guard "$tmp/nowhere")"; assert_eq "missing directory refused" 1 "$?"
d="$(new_demo nomarker)"; rm "$d/.groovenet-demo"
out="$(guard "$d")"; assert_eq "no marker refused" 1 "$?"; [[ "$out" == *"configure.sh"* ]] && ok || bad "refusal points at configure.sh"

d="$(new_demo otherhost)"; printf 'project=groovenet-demo\nhost=deadbeef\n' >"$d/.groovenet-demo"
out="$(guard "$d")"; assert_eq "marker from another machine refused" 1 "$?"; [[ "$out" == *"different machine"* ]] && ok || bad "says different machine"

d="$(new_demo prodname)"; sed -i.bak 's/^COMPOSE_PROJECT_NAME=.*/COMPOSE_PROJECT_NAME=groovenet/' "$d/.env"
out="$(guard "$d")"; assert_eq "the prod project name refused" 1 "$?"

d="$(new_demo markername)"; printf 'project=groovenet\nhost=%s\n' "$fp" >"$d/.groovenet-demo"
out="$(guard "$d")"; assert_eq "marker naming another project refused" 1 "$?"

d="$(new_demo open)"; sed -i.bak 's/^AUTH_REQUIRE_TOKENS=.*/AUTH_REQUIRE_TOKENS=false/' "$d/.env"
out="$(guard "$d")"; assert_eq "tokens not required refused" 1 "$?"
d="$(new_demo picker)"; sed -i.bak 's/^AUTH_PROFILE_PICKER=.*/AUTH_PROFILE_PICKER=true/' "$d/.env"
out="$(guard "$d")"; assert_eq "picker on refused" 1 "$?"

d="$(new_demo key)"; sed -i.bak 's/^OPENAI_API_KEY=.*/OPENAI_API_KEY=sk-x/' "$d/.env"
out="$(guard "$d")"; assert_eq "a credential on the box refused" 1 "$?"; [[ "$out" == *"OPENAI_API_KEY"* ]] && ok || bad "names the credential"
[[ "$out" != *"sk-x"* ]] && ok || bad "never prints the value"

d="$(new_demo profiles)"; sed -i.bak 's/^COMPOSE_PROFILES=.*/COMPOSE_PROFILES=downloads/' "$d/.env"
out="$(guard "$d")"; assert_eq "an optional service profile refused" 1 "$?"

d="$(new_demo shared)"
out="$(FAKE_PROJECTS=$'groovenet-demo\ngroovenet\n' guard "$d")"; assert_eq "another compose project on the host refused" 1 "$?"
[[ "$out" == *"other compose projects"* ]] && ok || bad "says other projects are running"

# restore.sh must refuse before it touches docker compose at all.
d="$(new_demo restore)"; sed -i.bak 's/^AUTH_REQUIRE_TOKENS=.*/AUTH_REQUIRE_TOKENS=false/' "$d/.env"
: >"$FAKE_DOCKER_LOG"
DEMO_DIR="$d" DEMO_SEED="$tmp/seed" DEMO_STATE="$tmp/state" DEMO_MACHINE_ID_FILE="$tmp/machine-id" FAKE_PROJECTS="" bash "$HOST/restore.sh" >/dev/null 2>&1
assert_eq "restore.sh on a non-demo install fails" 1 "$?"
assert_eq "and never ran docker compose" 0 "$(grep -c '^docker compose' "$FAKE_DOCKER_LOG")"
for s in reset health token; do
  : >"$FAKE_DOCKER_LOG"
  DEMO_DIR="$d" DEMO_SEED="$tmp/seed" DEMO_STATE="$tmp/state" DEMO_MACHINE_ID_FILE="$tmp/machine-id" FAKE_PROJECTS="" bash "$HOST/$s.sh" list >/dev/null 2>&1
  assert_eq "$s.sh on a non-demo install fails" 1 "$?"
  assert_eq "$s.sh never ran docker compose" 0 "$(grep -c '^docker compose' "$FAKE_DOCKER_LOG")"
done

# Everything is pinned to the demo project and directory.
d="$(new_demo pinned)"; mkdir -p "$tmp/seed"
out="$(DEMO_DIR="$d" FAKE_PROJECTS="" bash -c ". '$HOST/lib.sh'; dc ps -q; demo_psql -c 'select 1'" 2>&1; grep '^docker compose' "$FAKE_DOCKER_LOG" | tail -n 2)"
while read -r line; do
  [[ "$line" == "docker compose --project-name groovenet-demo --project-directory $d "* ]] && ok || bad "unpinned compose call: $line"
done < <(grep '^docker compose' "$FAKE_DOCKER_LOG" | tail -n 2)
grep -n 'docker compose\|docker volume\|docker rm\|docker system\|docker stop\|docker run' "$HOST"/*.sh | grep -v 'lib.sh' | grep -v ':[0-9]*:#' | grep -v ':[0-9]*:log ' >"$tmp/direct" || true
assert_eq "no script but lib.sh calls docker directly" 0 "$(wc -l <"$tmp/direct" | tr -d ' ')"

# env helpers.
printf "A=1\nB='two'\nC=\"three\"\nA=4\n" >"$tmp/e"
assert_eq "env_get takes the last value" 4 "$(bash -c ". '$HOST/lib.sh'; env_get '$tmp/e' A")"
assert_eq "env_get strips single quotes" two "$(bash -c ". '$HOST/lib.sh'; env_get '$tmp/e' B")"
assert_eq "env_get strips double quotes" three "$(bash -c ". '$HOST/lib.sh'; env_get '$tmp/e' C")"
assert_eq "env_get of a missing key is empty" "" "$(bash -c ". '$HOST/lib.sh'; env_get '$tmp/e' Z")"
bash -c ". '$HOST/lib.sh'; env_set '$tmp/e' B changed; env_set '$tmp/e' NEW x=y"
assert_eq "env_set replaces" changed "$(bash -c ". '$HOST/lib.sh'; env_get '$tmp/e' B")"
assert_eq "env_set appends and keeps = in values" x=y "$(bash -c ". '$HOST/lib.sh'; env_get '$tmp/e' NEW")"

# configure.sh turns an installer directory into the demo and the guard then accepts it.
d="$tmp/installed"; mkdir -p "$d"
cat >"$d/.env" <<'ENV'
COMPOSE_PROJECT_NAME=groovenet-demo
AUTH_REQUIRE_TOKENS=false
COMPOSE_PROFILES=downloads
OPENAI_API_KEY=sk-leftover
DISCOGS_USER_TOKEN=abc
ENV
: >"$d/.groovenet-install"
out="$(DEMO_DIR="$d" DEMO_STATE="$tmp/state" DEMO_MACHINE_ID_FILE="$tmp/machine-id" FAKE_PROJECTS="" bash "$HOST/configure.sh" 2>&1)"; assert_eq "configure.sh succeeds" 0 "$?"
assert_eq "tokens required" true "$(bash -c ". '$HOST/lib.sh'; env_get '$d/.env' AUTH_REQUIRE_TOKENS")"
assert_eq "picker off" false "$(bash -c ". '$HOST/lib.sh'; env_get '$d/.env' AUTH_PROFILE_PICKER")"
assert_eq "credentials cleared" "" "$(bash -c ". '$HOST/lib.sh'; env_get '$d/.env' OPENAI_API_KEY")$(bash -c ". '$HOST/lib.sh'; env_get '$d/.env' DISCOGS_USER_TOKEN")"
assert_eq "profiles cleared" "" "$(bash -c ". '$HOST/lib.sh'; env_get '$d/.env' COMPOSE_PROFILES")"
assert_eq "marker is private" 600 "$(stat -c %a "$d/.groovenet-demo" 2>/dev/null || stat -f %Lp "$d/.groovenet-demo")"
d2="$tmp/notinstaller"; mkdir -p "$d2"; cp "$d/.env" "$d2/.env"
DEMO_DIR="$d2" DEMO_STATE="$tmp/state" DEMO_MACHINE_ID_FILE="$tmp/machine-id" FAKE_PROJECTS="" bash "$HOST/configure.sh" >/dev/null 2>&1
assert_eq "configure.sh refuses a directory the installer did not make" 1 "$?"
sed -i.bak 's/^COMPOSE_PROJECT_NAME=.*/COMPOSE_PROJECT_NAME=groovenet/' "$d/.env"; rm -f "$d/.groovenet-demo"
DEMO_DIR="$d" DEMO_STATE="$tmp/state" DEMO_MACHINE_ID_FILE="$tmp/machine-id" FAKE_PROJECTS="" bash "$HOST/configure.sh" >/dev/null 2>&1
assert_eq "configure.sh refuses the default project name" 1 "$?"

echo "demo host tests: $pass passed, $failed failed"
[[ "$failed" == 0 ]]
