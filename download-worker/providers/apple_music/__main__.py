"""``python -m providers.apple_music``: the Apple Music (gamdl) download provider."""

import time

from common.config import logger
from groovenet_client.provider import run
from groovenet_client.provider.fetching import make_fetch
from groovenet_client.provider.observability import capture_exception, init_sentry
from groovenet_client.provider.usage import flush, maybe_flush

from .cookies import sync_cookies
from .download import download_with_gamdl
from .manifest import apple_music_health, manifest, record_wrapper_session
from .wrapper import session_state, wrapper_url

#: Seconds between looks at the wrapper's session. Apple can end it at any time, and the
#: status the app shows must not wait for a download to find out.
WRAPPER_CHECK_INTERVAL = 120

_last_wrapper_check = float("-inf")  # never checked; monotonic() can be small on a fresh boot


def probe_wrapper() -> None:
    """Look at the wrapper's session now and keep it for the provider's health. No wrapper, no check."""
    global _last_wrapper_check
    url = wrapper_url()
    if not url:
        return
    _last_wrapper_check = time.monotonic()
    state = session_state(url)
    record_wrapper_session(state)
    if state == "signed_in":
        logger.info("Wrapper v2 1.0.0 session is ready")
    else:
        logger.warning("Lossless unavailable: Wrapper v2 session is %s", state.replace("_", " "))


def tick() -> None:
    """Once per pass of the claim loop: re-check the session if it is due, and flush usage counters."""
    if time.monotonic() - _last_wrapper_check >= WRAPPER_CHECK_INTERVAL:
        probe_wrapper()
    sync_cookies()
    maybe_flush()


def main() -> None:
    init_sentry("download-worker")
    logger.info("Starting the apple-music provider...")
    probe_wrapper()
    sync_cookies()
    run(
        manifest(),
        make_fetch(download_with_gamdl, reports_fallback=True),
        apple_music_health,
        client_name="worker",
        tick=tick,
        on_stop=flush,
        on_error=capture_exception,
    )


if __name__ == "__main__":
    main()
