"""The apple-music provider manifest (#1676, #1678): what it puts in its heartbeat."""

import pytest
from providers.apple_music import manifest as apple


@pytest.fixture(autouse=True)
def no_session(monkeypatch, tmp_path):
    monkeypatch.setattr(apple, "_wrapper_session", None)
    monkeypatch.setenv("PROVIDER_INCOMING_DIR", str(tmp_path))
    monkeypatch.delenv("GAMDL_COOKIE_FILE", raising=False)
    monkeypatch.setattr(apple.time, "time", lambda: 1_790_000_000.0)


COOKIES_CHECK = {"id": "cookies", "label": "Cookies", "state": "missing", "checked_at": "2026-09-21T14:13:20Z"}


def test_the_manifest_names_the_links_the_provider_accepts():
    a = apple.manifest()
    assert a["id"] == "apple-music"
    assert a["accepts"] == [{"link_kind": "apple_music"}]
    assert a["contract"] == 1 and a["kind"] == "fetch"


def test_without_a_wrapper_apple_music_is_ok_with_no_session_check():
    assert apple.apple_music_health() == {"state": "ok", "checks": [COOKIES_CHECK]}
    assert apple.manifest()["capabilities"]["lossless"] is False


def test_signed_in_session_is_an_ok_check(monkeypatch):
    apple.record_wrapper_session("signed_in")
    assert apple.manifest()["capabilities"]["lossless"] is True
    assert apple.apple_music_health() == {
        "state": "ok",
        "checks": [
            {"id": "session", "label": "Session", "state": "signed_in", "checked_at": "2026-09-21T14:13:20Z"},
            COOKIES_CHECK,
        ],
    }


@pytest.mark.parametrize(
    ("state", "hint"),
    [("signed_out", "just wrapper-login"), ("unreachable", "wrapper is running")],
)
def test_a_lost_session_degrades_apple_music_only(state, hint):
    apple.record_wrapper_session(state)
    health = apple.apple_music_health()
    assert health["state"] == "degraded"
    assert hint in health["detail"]
    assert health["checks"][0]["state"] == state


def test_apple_music_publishes_the_gamdl_settings_as_its_schema():
    schema = apple.manifest()["settings_schema"]
    keys = [field["key"] for field in schema["fields"]]
    # The job fields the downloader reads, so the app's `options` pass straight through (#1677).
    assert keys[:-1] == [
        "quality",
        "sample_rate_cap",
        "lossless_fallback",
        "save_cover",
        "cover_format",
        "save_lyrics",
        "lyrics_format",
        "overwrite_existing",
        "skip_music_videos",
        "max_retries",
    ]
    assert all(field["type"] in {"enum", "boolean", "integer"} for field in schema["fields"][:-1])


def test_apple_music_declares_its_cookie_file_and_that_it_can_upgrade():
    manifest = apple.manifest()
    assert manifest["capabilities"]["upgrade"] is True
    cookie_field = manifest["settings_schema"]["fields"][-1]
    assert cookie_field["type"] == "secret_file" and cookie_field["key"] == "cookies"
    assert cookie_field["accept"] == [".txt"]
    assert "default" not in cookie_field
