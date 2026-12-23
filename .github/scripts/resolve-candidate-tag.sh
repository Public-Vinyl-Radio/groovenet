#!/usr/bin/env bash
# Pick the image tag a pull request's clean-install job should test against.
#   resolve-candidate-tag.sh            prints sha-<short> on stdout, logs on stderr
# Main's tip is the right answer while its docker-publish run is still going or
# succeeded. If that run failed, was cancelled or built nothing (#1642), waiting
# for it is pointless, so use the newest earlier main commit whose publish run
# succeeded and whose images exist.
# Needs: gh (GH_TOKEN, GITHUB_REPOSITORY), docker, GITHUB_REPOSITORY_OWNER.
# Optional: TIP_SHA (default: git rev-parse origin/main), RESOLVE_RUN_LIMIT (50).
set -euo pipefail

owner="${GITHUB_REPOSITORY_OWNER,,}"
tip="${TIP_SHA:-$(git rev-parse origin/main)}"

runs="$(gh run list --workflow docker-publish.yml --branch main --event push \
  --limit "${RESOLVE_RUN_LIMIT:-50}" --json databaseId,headSha,status,conclusion,url)"

images_exist() {
  local svc
  for svc in webapp webapp-migrate; do
    docker buildx imagetools inspect "ghcr.io/${owner}/${svc}:sha-${1:0:7}" >/dev/null 2>&1 || return 1
  done
}

choose() {
  local sha="$1" why="$2" behind
  behind="$(git rev-list --count "${sha}..${tip}" 2>/dev/null || echo unknown)"
  echo "Candidate images: sha-${sha:0:7} (${why}; ${behind} commit(s) behind main's tip ${tip:0:7})" >&2
  echo "sha-${sha:0:7}"
}

# Newest first. Skipping a commit with no run at all is deliberate: only the tip
# can legitimately lack one (the push was a moment ago), and it is handled below.
tip_status="$(jq -r --arg sha "$tip" 'map(select(.headSha == $sha)) | .[0].status // "none"' <<<"$runs")"
tip_conclusion="$(jq -r --arg sha "$tip" 'map(select(.headSha == $sha)) | .[0].conclusion // ""' <<<"$runs")"

case "$tip_status" in
  none) choose "$tip" "its publish run has not started yet" && exit 0 ;;
  completed) ;;
  *) choose "$tip" "its publish run is $tip_status, wait for it" && exit 0 ;;
esac

if [[ "$tip_conclusion" == "success" ]] && images_exist "$tip"; then
  choose "$tip" "its publish run succeeded" && exit 0
fi
echo "main's tip ${tip:0:7} has no usable images (publish run: ${tip_conclusion:-unknown}); looking for the last good commit" >&2

while IFS= read -r sha; do
  [[ "$sha" == "$tip" ]] && continue
  if images_exist "$sha"; then
    choose "$sha" "newest earlier commit with a successful publish and images" && exit 0
  fi
done < <(jq -r '.[] | select(.status == "completed" and .conclusion == "success") | .headSha' <<<"$runs")

echo "::error::no recent main commit has a successful docker-publish run with webapp and webapp-migrate images (looked at the last $(jq length <<<"$runs") runs). Fix docker-publish on main first." >&2
exit 1
