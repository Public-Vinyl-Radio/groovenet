import time
from unittest.mock import MagicMock

import pytest


@pytest.fixture(autouse=True)
def fresh_usage(monkeypatch):
    """Each test starts with empty usage counters and never posts them to an app."""
    from groovenet_client.provider import usage

    usage._buckets.clear()
    monkeypatch.setattr(usage, "_last_flush", time.monotonic())
    monkeypatch.setattr(usage, "_client", MagicMock())
    yield usage
    usage._buckets.clear()
