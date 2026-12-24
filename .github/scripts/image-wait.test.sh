#!/usr/bin/env bash
# Self-test for resolve-candidate-tag.sh and wait-for-images.sh (#1642), with
# stubbed `docker`, `gh` and `git`: no network.
#   .github/scripts/image-wait.test.sh
# shellcheck disable=SC2015 # assertions chain on purpose
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fails=0
pass() { echo "ok - $1"; }
fail() {
  echo "FAIL - $1"
  fails=$((fails + 1))
}
assert_eq() { [[ "$2" == "$3" ]] && pass "$1" || fail "$1: expected [$2], got [$3]"; }
assert_has() { [[ "$3" == *"$2"* ]] && pass "$1" || fail "$1: [$2] not in [$3]"; }

mkdir "$tmp/bin"
# docker: succeeds for tags listed (one per line, "sha-xxxxxxx") in $IMAGES_FILE.
# IMAGES_AFTER=N: tags in $LATE_FILE only exist from the Nth call on.
cat >"$tmp/bin/docker" <<'STUB'
#!/usr/bin/env bash
ref="${@: -1}"
tag="${ref##*:}"
n=$(($(cat "$STUB_DIR/calls" 2>/dev/null || echo 0) + 1))
echo "$n" >"$STUB_DIR/calls"
# A published index lists its platforms; tags in $STUB_DIR/amd64only are
# single-platform (a build from before multi-arch, or a half-published one).
found() {
  echo "Name: $ref"
  echo "  Platform:    linux/amd64"
  grep -qx "$tag" "$STUB_DIR/amd64only" 2>/dev/null || echo "  Platform:    linux/arm64"
  exit 0
}
grep -qx "$tag" "$STUB_DIR/images" && found
if [[ -f "$STUB_DIR/late" ]] && grep -qx "$tag" "$STUB_DIR/late" && ((n > ${IMAGES_AFTER:-0})); then found; fi
exit 1
STUB
cat >"$tmp/bin/gh" <<'STUB'
#!/usr/bin/env bash
case "$1 $2" in
  "run list") cat "$STUB_DIR/runs.json" ;;
  "run view") echo "${JOBS_OUT:-}" ;;
  *) exit 2 ;;
esac
STUB
cat >"$tmp/bin/git" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  rev-list) echo 3 ;;
  rev-parse) echo "$TIP_SHA" ;;
esac
STUB
chmod +x "$tmp/bin/"*

export STUB_DIR="$tmp" PATH="$tmp/bin:$PATH" GITHUB_REPOSITORY_OWNER=Acme GITHUB_REPOSITORY=Acme/repo
tip=aaaaaaa1111111111111111111111111111111aa
good=bbbbbbb2222222222222222222222222222222bb
old=ccccccc3333333333333333333333333333333cc
export TIP_SHA="$tip"

run() { # headSha status conclusion id
  printf '{"databaseId":%s,"headSha":"%s","status":"%s","conclusion":"%s","url":"https://example/runs/%s"}' "$4" "$1" "$2" "$3" "$4"
}
setup() { # runs-json-array images...
  printf '%s' "$1" >"$tmp/runs.json"
  shift
  printf '%s\n' "$@" >"$tmp/images"
  rm -f "$tmp/calls" "$tmp/late" "$tmp/amd64only"
}
resolve() { "$here/resolve-candidate-tag.sh" 2>"$tmp/err" || true; }

# --- resolve-candidate-tag.sh ---------------------------------------------
setup "[$(run "$tip" completed success 1),$(run "$good" completed success 2)]" sha-aaaaaaa
assert_eq "tip with a successful publish and images" sha-aaaaaaa "$(resolve)"

setup "[$(run "$tip" in_progress "" 1),$(run "$good" completed success 2)]" sha-bbbbbbb
assert_eq "tip still publishing: use the built commit" sha-bbbbbbb "$(resolve)"

setup "[$(run "$tip" in_progress "" 1)]"
assert_eq "nothing built, tip publishing: wait for the tip" sha-aaaaaaa "$(resolve)"

setup "[$(run "$good" completed success 2)]" sha-bbbbbbb
assert_eq "tip with no run yet: use the built commit" sha-bbbbbbb "$(resolve)"

setup "[$(run "$tip" completed cancelled 1),$(run "$good" completed success 2)]" sha-bbbbbbb
assert_eq "tip cancelled: last good commit" sha-bbbbbbb "$(resolve)"
assert_has "log says how far behind" "3 commit(s) behind" "$(cat "$tmp/err")"

setup "[$(run "$tip" completed failure 1),$(run "$good" completed cancelled 2),$(run "$old" completed success 3)]" sha-ccccccc sha-bbbbbbb
assert_eq "skips cancelled and failed runs" sha-ccccccc "$(resolve)"

setup "[$(run "$tip" completed success 1),$(run "$good" completed success 2)]" sha-aaaaaaa sha-bbbbbbb
printf 'sha-aaaaaaa\n' >"$tmp/amd64only"
assert_eq "tip with an amd64-only index is not a candidate (#1668)" sha-bbbbbbb "$(resolve)"

setup "[$(run "$tip" completed success 1),$(run "$good" completed success 2)]" sha-bbbbbbb
assert_eq "tip succeeded but built no images: fall back" sha-bbbbbbb "$(resolve)"

setup "[$(run "$tip" completed failure 1),$(run "$good" completed cancelled 2)]" sha-bbbbbbb
out="$(resolve)"
assert_eq "no good commit prints no tag" "" "$out"
assert_has "no good commit explains" "::error::no recent main commit" "$(cat "$tmp/err")"
"$here/resolve-candidate-tag.sh" >/dev/null 2>&1 && fail "no good commit exits non-zero" || pass "no good commit exits non-zero"

# --- wait-for-images.sh -----------------------------------------------------
export WAIT_INTERVAL_SECONDS=1 WAIT_DEADLINE_SECONDS=3
wait_run() { "$here/wait-for-images.sh" "$1" >"$tmp/out" 2>&1 && echo ok || echo fail; }

setup "[$(run "$tip" in_progress "" 1)]" sha-aaaaaaa
assert_eq "images already there" ok "$(wait_run sha-aaaaaaa)"

setup "[$(run "$tip" completed success 1)]"
printf 'sha-aaaaaaa\n' >"$tmp/late"
export IMAGES_AFTER=1
assert_eq "published but late, then appears" ok "$(wait_run sha-aaaaaaa)"
unset IMAGES_AFTER

setup "[$(run "$tip" completed cancelled 7)]"
assert_eq "cancelled publish fails fast" fail "$(JOBS_OUT="test / swift-api-coverage" wait_run sha-aaaaaaa)"
assert_has "names the run URL" "https://example/runs/7" "$(cat "$tmp/out")"
assert_has "names the failed job" "test / swift-api-coverage" "$(cat "$tmp/out")"
[[ "$(cat "$tmp/calls")" -le 2 ]] && pass "failed fast without polling" || fail "polled $(cat "$tmp/calls") times"

setup "[$(run "$tip" in_progress "" 1)]" sha-aaaaaaa
printf 'sha-aaaaaaa\n' >"$tmp/amd64only"
assert_eq "an amd64-only index is not ready (#1668)" fail "$(wait_run sha-aaaaaaa)"

setup "[$(run "$tip" in_progress "" 1)]"
start=$SECONDS
assert_eq "deadline reached" fail "$(wait_run sha-aaaaaaa)"
assert_has "deadline message" "did not appear within" "$(cat "$tmp/out")"
((SECONDS - start <= 6)) && pass "stops at the deadline" || fail "overran the deadline"

setup "[]"
assert_eq "no run for a release tag: just waits, then times out" fail "$(wait_run v1.2.3)"

((fails == 0)) || {
  echo "$fails failed"
  exit 1
}
echo "all passed"
