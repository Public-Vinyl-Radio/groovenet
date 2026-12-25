"""The ``yt-dlp`` provider's manifest (#1676, #1678, epic #1665)."""

from groovenet_client.providers import PROVIDER_CONTRACT_VERSION, ProviderHealth, ProviderManifest

PROVIDER_VERSION = "1.2.0"
YT_DLP_ID = "yt-dlp"


def health() -> ProviderHealth:
    return {"state": "ok"}


def manifest() -> ProviderManifest:
    return {
        "contract": PROVIDER_CONTRACT_VERSION,
        "id": YT_DLP_ID,
        "name": "yt-dlp",
        "version": PROVIDER_VERSION,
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
    }
