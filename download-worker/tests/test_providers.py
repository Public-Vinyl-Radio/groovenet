"""The worker registers apple-music and yt-dlp with the app (#1676)."""

import threading
from unittest.mock import MagicMock

import pytest
from groovenet_client import GroovenetApiError
from worker import main as worker_main
from worker import providers

OK = {"id": "x", "state": "ok", "routable": True, "contract_supported": True, "supported_contract": 1}


@pytest.fixture(autouse=True)
def no_session(monkeypatch):
    monkeypatch.setattr(providers, "_wrapper_session", None)


def by_id():
    return dict(providers.heartbeats())


def test_registers_both_built_in_providers():
    beats = by_id()
    assert set(beats) == {"apple-music", "yt-dlp"}
    assert beats["apple-music"]["accepts"] == [{"link_kind": "apple_music"}]
    assert beats["yt-dlp"]["accepts"] == [{"link_kind": "youtube"}, {"link_kind": "soundcloud"}]
    assert beats["yt-dlp"]["capabilities"]["needs_credentials"] is False
    assert all(beat["contract"] == 1 and beat["kind"] == "fetch" for beat in beats.values())


def test_without_a_wrapper_apple_music_is_ok_with_no_session_check():
    beat = by_id()["apple-music"]
    assert beat["health"] == {"state": "ok"}
    assert beat["capabilities"]["lossless"] is False


def test_signed_in_session_is_an_ok_check(monkeypatch):
    monkeypatch.setattr(providers.time, "time", lambda: 1_790_000_000.0)
    providers.record_wrapper_session("signed_in")
    beat = by_id()["apple-music"]
    assert beat["capabilities"]["lossless"] is True
    assert beat["health"] == {
        "state": "ok",
        "checks": [{"id": "session", "label": "Session", "state": "signed_in", "checked_at": "2026-09-21T14:13:20Z"}],
    }


@pytest.mark.parametrize(
    ("state", "hint"),
    [("signed_out", "just wrapper-login"), ("unreachable", "wrapper is running")],
)
def test_a_lost_session_degrades_apple_music_only(state, hint):
    providers.record_wrapper_session(state)
    beats = by_id()
    health = beats["apple-music"]["health"]
    assert health["state"] == "degraded"
    assert hint in health["detail"]
    assert health["checks"][0]["state"] == state
    assert beats["yt-dlp"]["health"] == {"state": "ok"}


def test_sends_each_heartbeat_and_survives_a_failure(caplog):
    client = MagicMock()
    client.register_provider.side_effect = [GroovenetApiError(404, "Not found"), OK]
    providers.send_heartbeats(client)
    assert [call.args[0] for call in client.register_provider.call_args_list] == ["apple-music", "yt-dlp"]
    assert "Provider heartbeat for apple-music failed" in caplog.text


def test_warns_when_the_app_does_not_speak_the_contract(caplog):
    client = MagicMock()
    client.register_provider.return_value = {**OK, "contract_supported": False, "supported_contract": 3}
    providers.send_heartbeats(client)
    assert "does not speak provider contract 1" in caplog.text


def test_the_thread_heartbeats_until_stopped(monkeypatch):
    sent = threading.Semaphore(0)
    monkeypatch.setattr(providers, "send_heartbeats", lambda client: sent.release())
    monkeypatch.setattr(providers, "GroovenetClient", MagicMock())
    monkeypatch.setattr(providers, "HEARTBEAT_INTERVAL", 0.01)
    stop = providers.start_heartbeat_thread()
    assert sent.acquire(timeout=2)
    assert sent.acquire(timeout=2)  # and again after the interval
    stop.set()
    for thread in threading.enumerate():
        if thread.name == "provider-heartbeat":
            thread.join(2)
            assert not thread.is_alive()


def test_probing_the_wrapper_records_the_session(monkeypatch):
    monkeypatch.setattr("worker.wrapper.wrapper_url", lambda: "http://wrapper")
    monkeypatch.setattr("worker.wrapper.session_state", lambda url: "signed_out")
    worker_main.probe_wrapper()
    assert providers._wrapper_session[0] == "signed_out"


def test_apple_music_publishes_the_gamdl_settings_as_its_schema():
    schema = by_id()["apple-music"]["settings_schema"]
    keys = [field["key"] for field in schema["fields"]]
    # The job fields the downloader reads, so the app's `options` pass straight through (#1677).
    assert keys == [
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
    assert all(field["type"] in {"enum", "boolean", "integer"} for field in schema["fields"])
    assert "settings_schema" not in by_id()["yt-dlp"]
