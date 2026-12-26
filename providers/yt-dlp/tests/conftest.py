import time
from unittest.mock import MagicMock

import pytest


@pytest.fixture(autouse=True)
def fresh_usage(monkeypatch):
    """Each test starts with empty usage counters and never posts them to an app."""
    from provider_ytdlp import usage

    usage._buckets.clear()
    monkeypatch.setattr(usage, "_last_flush", time.monotonic())
    monkeypatch.setattr(usage, "get_groovenet_client", MagicMock())
    yield usage
    usage._buckets.clear()
