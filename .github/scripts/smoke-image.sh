#!/usr/bin/env bash
# Smoke-test a locally loaded image before docker-publish pushes it (#1668 runs
# this on each architecture's native runner).
#   smoke-image.sh webapp|download-worker IMAGE
set -euo pipefail

kind="${1:?usage: smoke-image.sh webapp|download-worker IMAGE}"
img="${2:?usage: smoke-image.sh webapp|download-worker IMAGE}"

case "$kind" in
  # Catches a built-but-unbootable image (e.g. a Dockerfile CMD/WORKDIR
  # mismatch) before it reaches the registry or a deploy. No real
  # Postgres/Redis needed: the app's DB pool is lazy and every background
  # scheduler tick catches its own connection errors, so a crash here
  # means the process itself failed to start, not that a dependency was
  # unreachable.
  webapp)
    echo "Booting $img ..."
    docker run -d --name smoke-webapp \
      -e DATABASE_URL="postgres://smoke:smoke@127.0.0.1:5432/smoke" \
      "$img"

    healthy=false
    for _ in $(seq 1 30); do
      if docker exec smoke-webapp node -e \
        "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
        healthy=true
        break
      fi
      sleep 2
    done

    docker logs smoke-webapp
    docker rm -f smoke-webapp >/dev/null 2>&1 || true

    if [[ "$healthy" != "true" ]]; then
      echo "::error::webapp image never became healthy"
      exit 1
    fi
    echo "webapp image is healthy"
    ;;

  # gamdl crashes at import when its pywidevine/protobuf dependency does not
  # support the image's Python (a 3.14 base-image bump did exactly that and
  # failed every Apple Music download). gamdl 4 imports pywidevine lazily, so
  # `--help` alone no longer reaches it: import the worker's gamdl module and
  # the Widevine CDM too.
  download-worker)
    docker run --rm --entrypoint gamdl "$img" --help >/dev/null
    docker run --rm --entrypoint python "$img" -c \
      "import providers.apple_music.download, providers.ytdlp.download, providers.watch_folder.scanner, worker.main; from groovenet_client.provider import run; from pywidevine import PSSH, Cdm"
    echo "download-worker image runs gamdl"
    ;;

  *)
    echo "unknown smoke test: $kind" >&2
    exit 2
    ;;
esac
