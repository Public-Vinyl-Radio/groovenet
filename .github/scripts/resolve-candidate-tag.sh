#!/usr/bin/env bash
# Pick the image tag a pull request's clean-install job should test against.
#   resolve-candidate-tag.sh            prints sha-<short> on stdout, logs on stderr
# Takes the newest commit with a successful publish run and images, because the
# tip's own publish is often queued, cancelled or failed (#1642).
# Needs: gh (GH_TOKEN, GITHUB_REPOSITORY), docker, GITHUB_REPOSITORY_OWNER.
# Optional: TIP_SHA (default: git rev-parse origin/main), RESOLVE_RUN_LIMIT (50).
set -euo pipefail

owner="${GITHUB_REPOSITORY_OWNER,,}"
tip="${TIP_SHA:-$(git rev-parse origin/main)}"

runs="$(gh run list --workflow docker-publish.yml --branch main --event push \
  --limit "${RESOLVE_RUN_LIMIT:-50}" --json databaseId,headSha,status,conclusion,url)"

required="${REQUIRED_PLATFORMS:-linux/amd64 linux/arm64}" # a PR run that only tests amd64 sets this
# Both architectures must be in the index (#1668).
images_exist() {
  local svc out platforms want
  for svc in webapp webapp-migrate; do
    out="$(docker buildx imagetools inspect "ghcr.io/${owner}/${svc}:sha-${1:0:7}" 2>/dev/null)" || return 1
    platforms="$(grep -E '^\s*Platform:' <<<"$out" || true)"
    [[ -n "$platforms" ]] || platforms="linux/amd64"
    for want in $required; do grep -q "$want" <<<"$platforms" || return 1; done
  done
}

choose() {
  local sha="$1" why="$2" behind
  behind="$(git rev-list --count "${sha}..${tip}" 2>/dev/null || echo unknown)"
  echo "Candidate images: sha-${sha:0:7} (${why}; ${behind} commit(s) behind main's tip ${tip:0:7})" >&2
  echo "sha-${sha:0:7}"
}

# Newest successful publish whose images exist. Main publishes are serialised and
# a queued run is replaced by a newer push, so the tip often has no images and
# waiting for it can take longer than the job allows: take what is already built.
while IFS= read -r sha; do
  if images_exist "$sha"; then
    choose "$sha" "newest main commit with a successful publish and images" && exit 0
  fi
done < <(jq -r '.[] | select(.status == "completed" and .conclusion == "success") | .headSha' <<<"$runs")

# Nothing built yet. If the tip's publish is still running, waiting for it is the
# only option; if it concluded badly there is nothing to wait for.
tip_status="$(jq -r --arg sha "$tip" 'map(select(.headSha == $sha)) | .[0].status // "none"' <<<"$runs")"
if [[ "$tip_status" != "completed" ]]; then
  choose "$tip" "no published commit found; its publish run is $tip_status, wait for it" && exit 0
fi

echo "::error::no recent main commit has a successful docker-publish run with webapp and webapp-migrate images (looked at the last $(jq length <<<"$runs") runs). Fix docker-publish on main first." >&2
exit 1
