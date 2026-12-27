"""The smallest useful download provider: a manifest, a downloader and ``run``.

Copy this file to start a provider. The kit's tests run it (``tests/test_example_provider.py``),
so it stays working. It "downloads" by writing a tiny placeholder file; a real provider fetches
audio from its source into the scratch directory it is handed.

    APP_URL=http://app:3000 GROOVENET_TOKEN=... python minimal_provider.py
"""

import os

from groovenet_client.provider import run
from groovenet_client.provider.fetching import make_fetch, safe_name
from groovenet_client.provider.log import configure_logging
from groovenet_client.provider.observability import capture_exception, init_sentry
from groovenet_client.provider.usage import flush, maybe_flush, record_call
from groovenet_client.providers import PROVIDER_CONTRACT_VERSION, ProviderHealth, ProviderManifest

PROVIDER_ID = "example"

logger = configure_logging("provider-example")


def manifest() -> ProviderManifest:
    """What the app learns on registration: who this is and which links it can take."""
    return {
        "contract": PROVIDER_CONTRACT_VERSION,
        "id": PROVIDER_ID,
        "name": "Example",
        "version": "1.0.0",
        "kind": "fetch",
        "accepts": [{"link_kind": "example"}],
        "scopes": ["track"],
        "capabilities": {
            "match": False,
            "lossless": False,
            "formats": ["mp3"],
            "needs_credentials": False,
            "max_concurrency": 1,
        },
    }


def health() -> ProviderHealth:
    """Reported with every heartbeat. ``degraded`` or ``down`` plus a ``detail`` shows on the System page."""
    return {"state": "ok"}


def download(url, scratch_dir, track_id, _settings, log, _fallback_info):
    """Write the file for ``url`` into ``scratch_dir`` and return its path; raise to fail the job."""
    path = os.path.join(scratch_dir, f"{safe_name(track_id)}.mp3")
    with open(path, "wb") as out:
        out.write(url.encode())
    record_call(PROVIDER_ID, "download", "ok", 1.0)  # an outbound usage event (op names stay low-cardinality)
    log.append(f"wrote {path}")
    return path


def main() -> None:
    init_sentry(PROVIDER_ID)
    logger.info("Starting the example provider...")
    run(
        manifest(),
        make_fetch(download),
        health,
        tick=maybe_flush,
        on_stop=flush,
        on_error=capture_exception,
    )


if __name__ == "__main__":
    main()
