import subprocess
from unittest.mock import MagicMock

import fakeredis
import pytest


@pytest.fixture
def fake_redis():
    server = fakeredis.FakeServer()
    return fakeredis.FakeRedis(server=server, decode_responses=True)


@pytest.fixture(autouse=True)
def patch_redis(fake_redis, monkeypatch):
    """Replace the module-level redis_conn in every module that holds a reference."""
    monkeypatch.setattr("worker.redis_utils.redis_conn", fake_redis)
    monkeypatch.setattr("worker.main.redis_conn", fake_redis)


@pytest.fixture(autouse=True)
def no_provider_heartbeat(monkeypatch):
    """main() would otherwise start a thread that heartbeats to an app (#1676)."""
    mock = MagicMock()
    monkeypatch.setattr("worker.main.start_heartbeat_thread", mock)
    return mock


@pytest.fixture(autouse=True)
def no_provider_claims(monkeypatch):
    """run_once would otherwise ask an app for provider jobs (#1677)."""
    mock = MagicMock(return_value=False)
    monkeypatch.setattr("worker.main.claim_provider_jobs", mock)
    return mock


@pytest.fixture(autouse=True)
def reported_outcomes(monkeypatch):
    """Stop download jobs calling the app when they end; tests can assert on it."""
    mock = MagicMock()
    monkeypatch.setattr("worker.jobs.download.report_job_outcome", mock)
    monkeypatch.setattr("worker.jobs.apple_upgrade.report_job_outcome", mock)
    return mock


@pytest.fixture(autouse=True)
def fresh_usage(monkeypatch):
    """Each test starts with empty usage counters and never posts them to an app."""
    import time

    from worker import usage

    usage._buckets.clear()
    monkeypatch.setattr(usage, "_last_flush", time.monotonic())
    monkeypatch.setattr(usage, "get_groovenet_client", MagicMock())
    yield usage
    usage._buckets.clear()


@pytest.fixture
def completed_process():
    """Factory for subprocess.CompletedProcess with configurable fields."""

    def _make(returncode=0, stdout="", stderr=""):
        return subprocess.CompletedProcess(args=[], returncode=returncode, stdout=stdout, stderr=stderr)

    return _make
