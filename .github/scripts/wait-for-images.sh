#!/usr/bin/env bash
# Wait until the images a clean-install job pulls exist in GHCR, with both
# linux/amd64 and linux/arm64 in the index.
#   wait-for-images.sh TAG
# The push to main also starts docker-publish, which builds sha-<short> after
# its tests pass. While waiting, this watches that publish run: once it has
# concluded without success the images are never coming, so fail at once with
# the run URL and the jobs that failed (#1642).
# The total wait is bounded by WAIT_DEADLINE_MINUTES (default 20), which must stay
# under the calling job's timeout-minutes so this message is what the user sees.
# WAIT_DEADLINE_SECONDS and WAIT_INTERVAL_SECONDS (default 30) exist for tests.
# Needs gh (GH_TOKEN, GITHUB_REPOSITORY) for the publish-run check; without a
# sha-<short> tag the check is skipped.
set -euo pipefail

tag="${1:?usage: wait-for-images.sh TAG}"
owner="${GITHUB_REPOSITORY_OWNER,,}"
deadline="${WAIT_DEADLINE_SECONDS:-$((${WAIT_DEADLINE_MINUTES:-20} * 60))}"
interval="${WAIT_INTERVAL_SECONDS:-30}"
sha=""
[[ "$tag" == sha-* ]] && sha="${tag#sha-}"

# Ready only when the index lists both architectures (#1668): the per-arch
# builds push by digest and the merge job publishes the index last, but a tag
# from before multi-arch has one platform and must not pass for ready.
required="${REQUIRED_PLATFORMS:-linux/amd64 linux/arm64}" # a PR run that only tests amd64 sets this
images_exist() {
  local svc out platforms want
  for svc in webapp webapp-migrate; do
    out="$(docker buildx imagetools inspect "ghcr.io/${owner}/${svc}:${tag}" 2>/dev/null)" || return 1
    platforms="$(grep -E '^\s*Platform:' <<<"$out" || true)"
    [[ -n "$platforms" ]] || platforms="linux/amd64"
    for want in $required; do grep -q "$want" <<<"$platforms" || return 1; done
  done
}

# Exit 1 with an explanation when the publish run for $sha has concluded badly.
check_publish_run() {
  [[ -n "$sha" ]] || return 0
  local run status conclusion id url jobs
  run="$(gh run list --workflow docker-publish.yml --branch main --event push --limit 50 \
    --json databaseId,headSha,status,conclusion,url 2>/dev/null |
    jq -c --arg sha "$sha" 'map(select(.headSha | startswith($sha))) | .[0] // empty' 2>/dev/null)" || return 0
  [[ -n "$run" ]] || return 0
  status="$(jq -r .status <<<"$run")"
  conclusion="$(jq -r '.conclusion // ""' <<<"$run")"
  [[ "$status" == "completed" && "$conclusion" != "success" ]] || return 0
  id="$(jq -r .databaseId <<<"$run")"
  url="$(jq -r .url <<<"$run")"
  jobs="$(gh run view "$id" --json jobs \
    --jq '[.jobs[] | select(.conclusion != "success" and .conclusion != "skipped") | .name] | join(", ")' 2>/dev/null || true)"
  echo "::error::the docker-publish run for ${sha} ${conclusion}, so ${tag} will not be built: ${url} (jobs: ${jobs:-none failed, the build jobs were skipped})" >&2
  exit 1
}

start=$SECONDS
attempt=0
until images_exist; do
  elapsed=$((SECONDS - start))
  if ((elapsed >= deadline)); then
    echo "::error::candidate images ghcr.io/${owner}/webapp{,-migrate}:${tag} did not appear within ${elapsed}s" >&2
    exit 1
  fi
  check_publish_run
  attempt=$((attempt + 1))
  echo "waiting for ${tag} images (attempt ${attempt}, ${elapsed}s of ${deadline}s)..."
  remaining=$((deadline - elapsed))
  sleep "$((interval < remaining ? interval : remaining))"
done
echo "candidate images for ${tag} exist"
