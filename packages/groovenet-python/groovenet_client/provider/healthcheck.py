"""Container HEALTHCHECK for a provider: ``python -m groovenet_client.provider.healthcheck``.

``run`` touches an "alive" file from its heartbeat thread every 30 s; the check passes while
that file is recent. A provider has no Redis and no HTTP server, so a file is the signal.
"""

import os
import sys
import time

from . import DEFAULT_ALIVE_FILE, HEARTBEAT_INTERVAL

MAX_AGE = HEARTBEAT_INTERVAL * 3


def check(path: str | None = None, now: float | None = None) -> int:
    alive = path or os.getenv("PROVIDER_ALIVE_FILE", DEFAULT_ALIVE_FILE)
    try:
        age = (now if now is not None else time.time()) - os.path.getmtime(alive)
    except OSError:
        return 1
    return 0 if age < MAX_AGE else 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(check())
