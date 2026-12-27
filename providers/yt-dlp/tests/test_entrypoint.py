"""``python -m provider_ytdlp`` wires its parts into the kit (#1678, #1681)."""

from unittest.mock import MagicMock

from groovenet_client.provider.observability import capture_exception
from groovenet_client.provider.usage import flush, maybe_flush
from provider_ytdlp import __main__ as main_module
from provider_ytdlp import manifest as manifest_module


def test_main_runs_the_kit_with_its_manifest(monkeypatch):
    run = MagicMock()
    monkeypatch.setattr(main_module, "run", run)
    monkeypatch.setattr(main_module, "init_sentry", lambda _service: None)

    main_module.main()

    args, kwargs = run.call_args
    assert args[0] == manifest_module.manifest()
    assert args[2] is manifest_module.health
    assert kwargs["tick"] is maybe_flush and kwargs["on_stop"] is flush and kwargs["on_error"] is capture_exception
    assert kwargs["client_name"] == "worker"


def test_the_downloader_passes_only_what_yt_dlp_takes(monkeypatch):
    download = MagicMock(return_value="/scratch/t1.m4a")
    monkeypatch.setattr(main_module, "download_with_ytdlp", download)
    log = []

    assert main_module.download("https://youtu.be/x", "/scratch", "t1", {}, log, {}) == "/scratch/t1.m4a"
    download.assert_called_once_with("https://youtu.be/x", "/scratch", "t1", log_sink=log)
