#!/usr/bin/env bash
# The nightly reset (#1657): restore the sample library, then prove the result with health.sh.
# Run by groovenet-demo-reset.timer; safe to run by hand. Refuses anything but the demo install.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
"$HERE/restore.sh" "$@"
"$HERE/health.sh"
