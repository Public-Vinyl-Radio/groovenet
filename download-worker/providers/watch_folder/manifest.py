"""The watch-folder provider's manifest (#1679, epic #1665, design §5.1)."""

from groovenet_client.providers import PROVIDER_CONTRACT_VERSION, ProviderHealth, ProviderManifest

PROVIDER_VERSION = "1.0.0"
WATCH_FOLDER_ID = "watch-folder"

_health: ProviderHealth = {"state": "ok"}


def set_health(state: ProviderHealth) -> None:
    """The scanner reports here: an unreadable folder is `down`, the rest `ok`."""
    global _health
    _health = state


def health() -> ProviderHealth:
    return _health


def manifest() -> ProviderManifest:
    return {
        "contract": PROVIDER_CONTRACT_VERSION,
        "id": WATCH_FOLDER_ID,
        "name": "Watch folder",
        "version": PROVIDER_VERSION,
        "kind": "import",
        "accepts": [{"link_kind": "file"}],
        "scopes": ["track"],
        "capabilities": {
            "match": False,
            "lossless": True,
            "formats": ["flac", "alac", "m4a", "mp3", "opus", "wav"],
            "needs_credentials": False,
            "max_concurrency": 1,
        },
    }
