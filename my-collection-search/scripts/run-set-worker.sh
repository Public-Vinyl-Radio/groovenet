#!/usr/bin/env bash
# Run the set-derivation worker once, on the prod host (#1481).
#
# Not a deploy: nothing is pulled, migrated or swapped. It starts a throwaway
# fingerprint-set-worker next to the running stack, on the image the live
# fingerprint-service already runs, and it exits when fingerprint_set_queue is
# empty. The project name is fixed: a different one would not find the stack's
# volumes (see the prod volume collision, PR #539).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
cd "${PROJECT_DIR}"

PROJECT_NAME=dj-playlist
COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.bluegreen.yml -f docker-compose.prod.yml)
COMPOSE_CMD=(docker compose)
[[ -f "${PROJECT_DIR}/.env" ]] && COMPOSE_CMD+=(--env-file "${PROJECT_DIR}/.env")
[[ -f "${PROJECT_DIR}/.env.host" ]] && COMPOSE_CMD+=(--env-file "${PROJECT_DIR}/.env.host")

# The same overlays the deploy uses, or this call would see a different stack (#1680).
# shellcheck source=../../scripts/lib/compose-overlays.sh
source "${PROJECT_DIR}/scripts/lib/compose-overlays.sh"
host_value() {
  [[ -f "${PROJECT_DIR}/.env.host" ]] || return 0
  grep -E "^[[:space:]]*(export[[:space:]]+)?$1=" "${PROJECT_DIR}/.env.host" | tail -n 1 |
    sed -E "s/^[[:space:]]*(export[[:space:]]+)?$1=//; s/\r\$//; s/^[[:space:]]*[\"']//; s/[\"'][[:space:]]*\$//" || true
}
OVERLAYS="${COMPOSE_OVERLAYS-$(host_value COMPOSE_OVERLAYS)}"
DISABLED="${DOWNLOAD_PROVIDERS_DISABLED-$(host_value DOWNLOAD_PROVIDERS_DISABLED)}"
OVERLAY_ARGS=()
compose_overlay_args OVERLAY_ARGS "${PROJECT_DIR}" "${OVERLAYS}" "${DISABLED}" || exit 1
COMPOSE_FILES+=(${OVERLAY_ARGS[@]+"${OVERLAY_ARGS[@]}"})

# The tag the stack is running, so the worker matches the live fingerprint index.
if [[ -z "${IMAGE_TAG:-}" ]]; then
  image="$(docker inspect --format '{{.Config.Image}}' groovenet_fingerprint_service)"
  IMAGE_TAG="${image##*:}"
fi
export IMAGE_TAG

# `run` starts the service's profile-less dependencies only if they are down.
COMPOSE_PROFILES="${COMPOSE_PROFILES:+${COMPOSE_PROFILES},}sets" exec \
  "${COMPOSE_CMD[@]}" -p "${PROJECT_NAME}" "${COMPOSE_FILES[@]}" run --rm fingerprint-set-worker
