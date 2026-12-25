"""``python -m providers.apple_music`` and ``python -m providers.ytdlp`` wire their parts into the kit (#1678)."""

from unittest.mock import MagicMock

from common.observability import capture_exception
from common.usage import flush, maybe_flush
from providers.apple_music import __main__ as apple_main
from providers.apple_music import manifest as apple_manifest
from providers.ytdlp import __main__ as ytdlp_main
from providers.ytdlp import manifest as ytdlp_manifest


def test_apple_music_main_probes_the_wrapper_then_runs_the_kit(monkeypatch):
    order = []
    run = MagicMock(side_effect=lambda *a, **k: order.append("run"))
    monkeypatch.setattr(apple_main, "run", run)
    monkeypatch.setattr(apple_main, "init_sentry", lambda: order.append("sentry"))
    monkeypatch.setattr(apple_main, "probe_wrapper", lambda: order.append("probe"))

    apple_main.main()

    assert order == ["sentry", "probe", "run"]
    args, kwargs = run.call_args
    assert args[0]["id"] == "apple-music"
    assert args[2] is apple_manifest.apple_music_health
    assert kwargs["tick"] is apple_main.tick and kwargs["on_stop"] is flush and kwargs["on_error"] is capture_exception
    assert kwargs["client_name"] == "worker"


def test_ytdlp_main_runs_the_kit_with_its_manifest(monkeypatch):
    run = MagicMock()
    monkeypatch.setattr(ytdlp_main, "run", run)
    monkeypatch.setattr(ytdlp_main, "init_sentry", lambda: None)

    ytdlp_main.main()

    args, kwargs = run.call_args
    assert args[0] == ytdlp_manifest.manifest()
    assert args[2] is ytdlp_manifest.health
    assert kwargs["tick"] is maybe_flush and kwargs["on_stop"] is flush


def test_ytdlp_downloader_passes_only_what_yt_dlp_takes(monkeypatch):
    download = MagicMock(return_value="/scratch/t1.m4a")
    monkeypatch.setattr(ytdlp_main, "download_with_ytdlp", download)
    log = []

    assert ytdlp_main.download("https://youtu.be/x", "/scratch", "t1", {"quality": "x"}, log, {}) == "/scratch/t1.m4a"
    download.assert_called_once_with("https://youtu.be/x", "/scratch", "t1", log_sink=log)
