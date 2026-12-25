"""The worker's two built-in download providers, registered with the app (#1676, epic #1665).

``apple-music`` (gamdl) and ``yt-dlp`` are the same process today, so this one worker
sends a heartbeat for each. The app lists them, derives their health from how recently
they reported, and shows the wrapper's session as the Apple Music provider's ``session``
check. Registration is best-effort: an older app has no route for it, and a failed
heartbeat must never affect a download.
"""

import os
import threading
import time
from datetime import UTC, datetime

from groovenet_client import GroovenetClient
from groovenet_client.providers import PROVIDER_CONTRACT_VERSION, ProviderHealth, ProviderHeartbeat

from .config import logger

#: Seconds between heartbeats. The app calls a provider down after 90 s of silence.
HEARTBEAT_INTERVAL = 30
WORKER_VERSION = "1.1.0"

APPLE_MUSIC_ID = "apple-music"
YT_DLP_ID = "yt-dlp"

#: The session as the wrapper probe last saw it: (state, unix seconds), or None without a wrapper.
_wrapper_session: tuple[str, float] | None = None


def record_wrapper_session(state: str) -> None:
    """Remember the wrapper probe's result, to report as the Apple Music ``session`` check."""
    global _wrapper_session
    _wrapper_session = (state, time.time())


def _iso(timestamp: float) -> str:
    return datetime.fromtimestamp(timestamp, UTC).isoformat().replace("+00:00", "Z")


def apple_music_health() -> ProviderHealth:
    """Ok, or degraded while lossless is unavailable: downloads still arrive, as AAC."""
    if _wrapper_session is None:
        return {"state": "ok"}
    state, checked_at = _wrapper_session
    health: ProviderHealth = {
        "state": "ok" if state == "signed_in" else "degraded",
        "checks": [{"id": "session", "label": "Session", "state": state, "checked_at": _iso(checked_at)}],
    }
    if state == "signed_out":
        health["detail"] = "Lossless downloads are coming down as AAC. Run just wrapper-login, then queue them again."
    elif state != "signed_in":
        health["detail"] = "Lossless downloads are coming down as AAC. Check that the wrapper is running."
    return health


def _quality_options() -> list[dict[str, str]]:
    return [
        {"value": "best", "label": "Best available"},
        {"value": "lossless", "label": "Lossless (needs the wrapper)"},
        {"value": "high", "label": "High (AAC 256 kbps)"},
        {"value": "standard", "label": "Standard"},
    ]


#: The old gamdl settings as the provider's settings schema (#1677, design 3.6). Keys are the
#: job fields the downloader reads, so the app's `options` pass straight through.
APPLE_MUSIC_SETTINGS: dict = {
    "fields": [
        {"type": "enum", "key": "quality", "label": "Audio quality", "default": "best", "options": _quality_options()},
        {
            "type": "integer",
            "key": "sample_rate_cap",
            "label": "Sample rate cap (Hz)",
            "default": 48000,
            "min": 44100,
            "max": 192000,
        },
        {
            "type": "boolean",
            "key": "lossless_fallback",
            "label": "Fall back to AAC when lossless fails",
            "default": True,
        },
        {"type": "boolean", "key": "save_cover", "label": "Save cover art", "default": False},
        {
            "type": "enum",
            "key": "cover_format",
            "label": "Cover format",
            "default": "jpg",
            "options": [{"value": v, "label": v.upper()} for v in ("jpg", "png", "raw")],
        },
        {"type": "boolean", "key": "save_lyrics", "label": "Save lyrics", "default": False},
        {
            "type": "enum",
            "key": "lyrics_format",
            "label": "Lyrics format",
            "default": "lrc",
            "options": [{"value": v, "label": v.upper()} for v in ("lrc", "srt", "ttml")],
        },
        {"type": "boolean", "key": "overwrite_existing", "label": "Overwrite existing files", "default": False},
        {"type": "boolean", "key": "skip_music_videos", "label": "Skip music videos", "default": True},
        {"type": "integer", "key": "max_retries", "label": "Retries", "default": 3, "min": 0, "max": 10},
    ]
}


def heartbeats() -> list[tuple[str, ProviderHeartbeat]]:
    """The manifest and current health of each built-in provider."""
    apple: ProviderHeartbeat = {
        "contract": PROVIDER_CONTRACT_VERSION,
        "id": APPLE_MUSIC_ID,
        "name": "Apple Music",
        "version": WORKER_VERSION,
        "kind": "fetch",
        "accepts": [{"link_kind": "apple_music"}],
        "scopes": ["track", "album"],
        "capabilities": {
            "match": False,
            "lossless": _wrapper_session is not None,
            "formats": ["flac", "alac", "m4a"],
            "needs_credentials": True,
            "max_concurrency": 1,
        },
        "settings_schema": APPLE_MUSIC_SETTINGS,  # type: ignore[typeddict-item]
        "health": apple_music_health(),
    }
    yt_dlp: ProviderHeartbeat = {
        "contract": PROVIDER_CONTRACT_VERSION,
        "id": YT_DLP_ID,
        "name": "yt-dlp",
        "version": WORKER_VERSION,
        "kind": "fetch",
        "accepts": [{"link_kind": "youtube"}, {"link_kind": "soundcloud"}],
        "scopes": ["track"],
        "capabilities": {
            "match": False,
            "lossless": False,
            "formats": ["m4a", "mp3", "opus"],
            "needs_credentials": False,
            "max_concurrency": 1,
        },
        "health": {"state": "ok"},
    }
    return [(APPLE_MUSIC_ID, apple), (YT_DLP_ID, yt_dlp)]


def send_heartbeats(client: GroovenetClient) -> None:
    """One heartbeat per provider. Each is independent: one failing does not skip the other."""
    for provider_id, heartbeat in heartbeats():
        try:
            response = client.register_provider(provider_id, heartbeat, timeout=10)
        except Exception as error:
            logger.warning("Provider heartbeat for %s failed: %s", provider_id, error)
            continue
        if not response["contract_supported"]:
            logger.warning(
                "The app does not speak provider contract %s (it speaks %s); %s will not be routed",
                PROVIDER_CONTRACT_VERSION,
                response["supported_contract"],
                provider_id,
            )


def _heartbeat_loop(stop: threading.Event) -> None:
    # Its own client: a Session is not shared across threads, and a download blocks the
    # main loop for minutes, far longer than the app waits before calling a provider down.
    client = GroovenetClient(os.getenv("APP_URL", "http://app:3000"), timeout=10, client_name="worker")
    while True:
        send_heartbeats(client)
        if stop.wait(HEARTBEAT_INTERVAL):
            return


def start_heartbeat_thread() -> threading.Event:
    """Heartbeat both providers from a daemon thread; set the returned event to stop it."""
    stop = threading.Event()
    threading.Thread(target=_heartbeat_loop, args=(stop,), name="provider-heartbeat", daemon=True).start()
    return stop
