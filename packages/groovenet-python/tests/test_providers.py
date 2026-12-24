"""The provider TypedDicts follow the contract in `@groovenet/contracts`."""

import re
import typing
from pathlib import Path

import pytest
from groovenet_client import providers

CONTRACT = Path(__file__).resolve().parents[2] / "groovenet-contracts" / "src" / "downloadProviders.ts"

needs_contract = pytest.mark.skipif(not CONTRACT.exists(), reason="contracts source not present")


def _ts_tuple(name: str) -> list[str]:
    source = CONTRACT.read_text()
    match = re.search(rf"export const {name} = \[(.*?)\] as const", source, re.S)
    assert match, name
    return re.findall(r'"([^"]+)"', match.group(1))


@needs_contract
def test_contract_version_matches():
    source = CONTRACT.read_text()
    assert f"PROVIDER_CONTRACT_VERSION = {providers.PROVIDER_CONTRACT_VERSION};" in source


@needs_contract
@pytest.mark.parametrize(
    ("ts_name", "alias"),
    [
        ("PROVIDER_ERROR_CODES", providers.ProviderErrorCode),
        ("PROVIDER_KINDS", providers.ProviderKind),
        ("PROVIDER_SCOPES", providers.ProviderScope),
        ("PROVIDER_OPS", providers.ProviderOp),
        ("PROVIDER_FORMATS", providers.ProviderFormat),
        ("PROVIDER_HEALTH_STATES", providers.ProviderHealthState),
    ],
)
def test_literals_match_the_contract(ts_name, alias):
    assert list(typing.get_args(alias)) == _ts_tuple(ts_name)


def test_typed_dicts_build_the_documented_shapes():
    manifest: providers.ProviderManifest = {
        "contract": providers.PROVIDER_CONTRACT_VERSION,
        "id": "apple-music",
        "name": "Apple Music",
        "version": "1.0.0",
        "kind": "fetch",
        "accepts": [{"link_kind": "apple_music"}, {"url_host": "music.apple.com"}],
        "scopes": ["track", "album"],
        "capabilities": {
            "match": False,
            "lossless": True,
            "formats": ["flac"],
            "needs_credentials": True,
            "max_concurrency": 1,
        },
    }
    heartbeat: providers.ProviderHeartbeat = {**manifest, "health": {"state": "ok"}}
    assert heartbeat["health"]["state"] == "ok"
    assert providers.ProviderManifest.__required_keys__ >= {"contract", "id", "kind", "accepts"}
    assert "settings_schema" in providers.ProviderManifest.__optional_keys__
    assert "health" in providers.ProviderHeartbeat.__required_keys__
    assert "replace" in providers.ProviderJob.__optional_keys__
    assert "error" in providers.FetchResult.__optional_keys__
    assert "files" in providers.FetchResult.__required_keys__
    assert "candidates" in providers.MatchResult.__required_keys__
    assert {"path", "format", "bytes"} <= providers.ProviderFile.__required_keys__
