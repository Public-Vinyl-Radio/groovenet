"""The ``apple-music`` provider's manifest, health and settings schema (#1676, #1678, epic #1665).

The app lists the provider, derives its state from how recently it reported, and shows the
wrapper's session as its ``session`` check. The kit (``groovenet_client.provider``) sends the
heartbeat; this module says what to put in it.
"""

import time
from datetime import UTC, datetime

from groovenet_client.providers import PROVIDER_CONTRACT_VERSION, ProviderHealth, ProviderManifest

from .cookies import COOKIES_KEY, cookie_check_state

PROVIDER_VERSION = "1.2.0"
APPLE_MUSIC_ID = "apple-music"

#: The session as the wrapper probe last saw it: (state, unix seconds), or None without a wrapper.
_wrapper_session: tuple[str, float] | None = None


def record_wrapper_session(state: str) -> None:
    """Remember the wrapper probe's result, to report as the Apple Music ``session`` check."""
    global _wrapper_session
    _wrapper_session = (state, time.time())


def _iso(timestamp: float) -> str:
    return datetime.fromtimestamp(timestamp, UTC).isoformat().replace("+00:00", "Z")


def apple_music_health() -> ProviderHealth:
    """Ok, or degraded while lossless is unavailable: downloads still arrive, as AAC.

    The `cookies` check is what Settings shows beside the uploaded file: the app does not inspect it.
    """
    cookies = {
        "id": COOKIES_KEY,
        "label": "Cookies",
        "state": cookie_check_state(),
        "checked_at": _iso(time.time()),
    }
    if _wrapper_session is None:
        return {"state": "ok", "checks": [cookies]}  # type: ignore[list-item]
    state, checked_at = _wrapper_session
    health: ProviderHealth = {
        "state": "ok" if state == "signed_in" else "degraded",
        "checks": [
            {"id": "session", "label": "Session", "state": state, "checked_at": _iso(checked_at)},
            cookies,  # type: ignore[list-item]
        ],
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
        {
            "type": "secret_file",
            "key": COOKIES_KEY,
            "label": "Cookie file",
            "help": "Your signed-in session, exported from the browser as cookies.txt. Cookies expire: upload a fresh file if downloads start failing.",
            "accept": [".txt"],
        },
    ]
}


def manifest() -> ProviderManifest:
    return {
        "contract": PROVIDER_CONTRACT_VERSION,
        "id": APPLE_MUSIC_ID,
        "name": "Apple Music",
        "version": PROVIDER_VERSION,
        "kind": "fetch",
        "accepts": [{"link_kind": "apple_music"}],
        "scopes": ["track", "album"],
        "capabilities": {
            "match": False,
            "lossless": _wrapper_session is not None,
            "formats": ["flac", "alac", "m4a"],
            "needs_credentials": True,
            "upgrade": True,
            "max_concurrency": 1,
        },
        "settings_schema": APPLE_MUSIC_SETTINGS,  # type: ignore[typeddict-item]
    }
