"""The manifest the app registers for the yt-dlp provider (#1676, #1681)."""

from groovenet_client.providers import PROVIDER_CONTRACT_VERSION
from provider_ytdlp import manifest


def test_the_manifest_claims_youtube_and_soundcloud_links_only():
    m = manifest.manifest()
    assert m["contract"] == PROVIDER_CONTRACT_VERSION
    assert (m["id"], m["kind"], m["scopes"]) == ("yt-dlp", "fetch", ["track"])
    assert m["accepts"] == [{"link_kind": "youtube"}, {"link_kind": "soundcloud"}]
    assert m["capabilities"]["needs_credentials"] is False
    assert m["capabilities"]["lossless"] is False
    assert "settings_schema" not in m


def test_health_is_ok():
    assert manifest.health() == {"state": "ok"}
