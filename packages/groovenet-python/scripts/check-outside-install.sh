#!/usr/bin/env bash
# Build the kit and use it the way a provider in another repository would: a clean venv, the
# built wheel installed from a directory outside this checkout, the provider API imported, and
# the kit's contract tests run against the installed copy (never the source tree).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

uv build --wheel --out-dir "$work/dist" "$here" >/dev/null
uv venv --quiet "$work/venv"
# The wheel's extras too: the optional Sentry reporting is part of the public API.
wheel="$(ls "$work"/dist/*.whl)"
uv pip install --quiet --python "$work/venv/bin/python" "${wheel}[sentry]" pytest

# Only tests and the example provider are copied, so nothing can import the source package.
mkdir "$work/outside"
cp -R "$here/tests" "$here/examples" "$work/outside/"
cd "$work/outside"

"$work/venv/bin/python" -I - <<'PY'
import groovenet_client
from groovenet_client.provider import run, FetchFailed, JobContext
from groovenet_client.provider import fetching, files, log, observability, subprocess_utils, testing, usage

assert "site-packages" in groovenet_client.__file__, groovenet_client.__file__
print("imported the provider API from", groovenet_client.__file__)
PY

# The contract tests that need no OpenAPI spec or repo layout.
"$work/venv/bin/python" -m pytest -q tests/test_provider_kit.py tests/test_provider_fetching.py \
  tests/test_provider_files.py tests/test_provider_usage.py tests/test_provider_log.py \
  tests/test_provider_subprocess_utils.py tests/test_example_provider.py
