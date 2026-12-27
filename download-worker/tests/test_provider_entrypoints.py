"""``python -m providers.apple_music`` wires its parts into the kit (#1678)."""

from unittest.mock import MagicMock

from groovenet_client.provider.observability import capture_exception
from groovenet_client.provider.usage import flush
from providers.apple_music import __main__ as apple_main
from providers.apple_music import manifest as apple_manifest


def test_apple_music_main_probes_the_wrapper_then_runs_the_kit(monkeypatch):
    order = []
    run = MagicMock(side_effect=lambda *a, **k: order.append("run"))
    monkeypatch.setattr(apple_main, "run", run)
    monkeypatch.setattr(apple_main, "init_sentry", lambda _service: order.append("sentry"))
    monkeypatch.setattr(apple_main, "probe_wrapper", lambda: order.append("probe"))

    apple_main.main()

    assert order == ["sentry", "probe", "run"]
    args, kwargs = run.call_args
    assert args[0]["id"] == "apple-music"
    assert args[2] is apple_manifest.apple_music_health
    assert kwargs["tick"] is apple_main.tick and kwargs["on_stop"] is flush and kwargs["on_error"] is capture_exception
    assert kwargs["client_name"] == "worker"
