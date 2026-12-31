"""The Apple Music cookie file, fetched from the app (#1724).

The owner uploads the file in Settings under the provider's `cookies` setting. The app keeps it and
hands it out only to this provider's own token, so the provider needs no volume shared with the app:
it writes the file into its own directory (`<incoming>/.state/`, which the app never sweeps) and
reads it from there. The legacy shared `cookie_data` path still resolves, after this one, until the
app stops writing it.
"""

import os
import time

from common.config import logger
from groovenet_client.client import GroovenetApiError, GroovenetClient
from groovenet_client.provider.files import download_secret_file

PROVIDER_ID = "apple-music"
COOKIES_KEY = "cookies"
COOKIE_SYNC_INTERVAL = 60  # seconds between fetches; a new upload is picked up within a minute

_last_sync = float("-inf")
_client: GroovenetClient | None = None


def synced_cookie_path() -> str:
    incoming = os.getenv("PROVIDER_INCOMING_DIR", "/app/incoming")
    return os.path.join(incoming, ".state", "cookies.txt")


def sync_cookies(now: float | None = None) -> None:
    """Fetch the owner's cookie file when one is due. Never raises: downloads fall back to what is on disk."""
    global _last_sync, _client
    moment = time.monotonic() if now is None else now
    if moment - _last_sync < COOKIE_SYNC_INTERVAL:
        return
    _last_sync = moment
    destination = synced_cookie_path()
    try:
        _client = _client or GroovenetClient(os.getenv("APP_URL", "http://app:3000"), client_name="worker")
        if not download_secret_file(_client, PROVIDER_ID, COOKIES_KEY, destination) and os.path.exists(destination):
            # The owner removed the upload: stop using the last copy.
            os.unlink(destination)
            logger.info("The cookie file was removed in Settings; deleted the local copy")
    except (GroovenetApiError, OSError) as e:
        logger.warning("Could not fetch the cookie file from the app: %s", e)


def cookie_check_state(path: str | None = None) -> str:
    """What the Settings page shows next to the uploaded file: ok, or why it will not be used."""
    target = path or synced_cookie_path()
    if not os.path.exists(target):
        legacy = os.getenv("GAMDL_COOKIE_FILE")
        if not (legacy and os.path.exists(legacy)):
            return "missing"
        target = legacy
    try:
        with open(target) as f:
            content = f.read().lower()
    except OSError:
        return "unreadable"
    if not content.strip():
        return "empty"
    return "ok" if "apple" in content else "no_apple_cookies"
