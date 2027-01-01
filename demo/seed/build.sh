#!/usr/bin/env bash
# Builds the demo seed bundle end to end (#1657): a throwaway stack, the seed, the export.
#
#   demo/seed/build.sh [--out DIR] [--concurrency N]      default DIR: demo/.bundle
#
# Needs docker, ffmpeg, node 22+, about 12 GB of disk and an hour (the audio is analysed by
# Essentia as it is uploaded). Downloads are cached in demo/.cache, so a rerun is quick. Copy the
# resulting DIR to the demo box (see demo/README.md). Nothing here touches any other stack.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OUT="$REPO/demo/.bundle"
CONCURRENCY=3
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT="${2:?--out needs a directory}"; shift 2 ;;
    --concurrency) CONCURRENCY="${2:?}"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
command -v ffmpeg >/dev/null || { echo "ffmpeg is required" >&2; exit 1; }
[[ ! -e "$OUT/db.dump" ]] || { echo "$OUT already holds a bundle; remove it first" >&2; exit 1; }

"$HERE/stack.sh" up
node "$HERE/build.mjs" --app "$("$HERE/stack.sh" url)" --cache "$REPO/demo/.cache" --concurrency "$CONCURRENCY"
"$HERE/stack.sh" export "$OUT"
node "$HERE/bundle-info.mjs" "$OUT" "$(grep '^IMAGE_TAG=' "$REPO/demo/.build/env" | cut -d= -f2)"
echo "Bundle ready in $OUT. Remove the throwaway stack with: demo/seed/stack.sh down"
