import json
import subprocess
from datetime import UTC, datetime
from unittest.mock import MagicMock

import pytest
import requests
from groovenet_client.provider import usage

# The fixture stands in for these; the originals are kept to test them.
real_client = usage._client
real_getter = usage.get_groovenet_client

AT = datetime(2026, 12, 16, 10, 42, 7, tzinfo=UTC)


@pytest.mark.parametrize(
    ("status", "expected"),
    [(200, "ok"), (302, "ok"), (404, "error"), (429, "rate_limited"), (500, "error"), (0, "error")],
)
def test_http_outcome(status, expected):
    assert usage.http_outcome(status) == expected


@pytest.mark.parametrize(
    ("returncode", "stderr", "expected"),
    [
        (0, "", "ok"),
        (0, "429 noise on a success", "ok"),
        (1, "ERROR: HTTP Error 429: Too Many Requests", "rate_limited"),
        (1, "rate-limited by the site", "rate_limited"),
        (1, "ERROR: Video unavailable", "error"),
        (1, None, "error"),
    ],
)
def test_stderr_outcome(returncode, stderr, expected):
    assert usage.stderr_outcome(returncode, stderr) == expected


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (TimeoutError(), "timeout"),
        (subprocess.TimeoutExpired("gamdl", 300), "timeout"),
        (requests.ReadTimeout(), "timeout"),
        (Exception("Rate limited by Apple Music - please try again later"), "rate_limited"),
        (Exception("Track not found on Apple Music"), "error"),
    ],
)
def test_error_outcome(error, expected):
    assert usage.error_outcome(error) == expected


def test_record_call_logs_a_json_line_and_counts(capsys):
    usage.record_call("youtube", "download", "ok", 1200.4, bytes_written=2048, now=AT)
    usage.record_call("youtube", "download", "ok", 800, now=AT)

    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert lines[0] == {
        "evt": "outbound",
        "provider": "youtube",
        "op": "download",
        "source": "pipeline",
        "outcome": "ok",
        "ms": 1200,
        "bytes": 2048,
    }
    assert "bytes" not in lines[1]
    (bucket,) = usage._drain()
    assert bucket == {
        "hour": "2026-12-16T10:00:00+00:00",
        "provider": "youtube",
        "op": "download",
        "source": "pipeline",
        "outcome": "ok",
        "count": 2,
        "error_count": 0,
        "total_ms": 2000.4,
        "max_ms": 1200.4,
    }


def test_record_call_includes_http_fields_and_internal_tag(capsys):
    usage.record_call(
        "essentia", "analyze", "error", 5, method="POST", host="essentia:8001", status=500, internal=True, now=AT
    )

    line = json.loads(capsys.readouterr().out)
    assert line["method"] == "POST"
    assert line["host"] == "essentia:8001"
    assert line["status"] == 500
    assert line["internal"] is True
    assert usage._drain()[0]["error_count"] == 1


def test_outcomes_and_hours_are_separate_buckets():
    usage.record_call("youtube", "download", "ok", 1, now=AT)
    usage.record_call("youtube", "download", "rate_limited", 1, now=AT)
    usage.record_call("youtube", "download", "ok", 1, now=datetime(2026, 12, 16, 11, 0, tzinfo=UTC))

    assert len(usage._drain()) == 3


def test_record_call_never_raises(monkeypatch, caplog):
    monkeypatch.setattr(usage, "_hour", MagicMock(side_effect=RuntimeError("boom")))

    usage.record_call("youtube", "download", "ok", 1)

    assert "Could not record usage" in caplog.text


def test_flush_posts_and_empties_the_buffer(fresh_usage):
    client = usage._client.return_value
    client.post_usage.return_value = {"accepted": 1}
    usage.record_call("apple_music", "download", "ok", 10, now=AT)

    assert usage.flush() == 1

    (buckets,), kwargs = client.post_usage.call_args
    assert buckets[0]["provider"] == "apple_music"
    assert kwargs == {"timeout": usage.POST_TIMEOUT_SECONDS}
    assert usage._buckets == {}


def test_flush_with_nothing_buffered_posts_nothing():
    assert usage.flush() == 0
    usage._client.return_value.post_usage.assert_not_called()


def test_a_failed_post_drops_the_batch_with_a_warning(caplog):
    client = usage._client.return_value
    client.post_usage.side_effect = requests.ConnectionError("app down")
    usage.record_call("apple_music", "download", "ok", 10, now=AT)

    assert usage.flush() == 0

    assert "Dropped 1 usage buckets" in caplog.text
    assert usage._buckets == {}
    assert usage.flush() == 0
    client.post_usage.assert_called_once()


def test_flush_splits_batches_at_the_server_limit(monkeypatch):
    monkeypatch.setattr(usage, "MAX_BUCKETS_PER_POST", 2)
    client = usage._client.return_value
    client.post_usage.side_effect = [{"accepted": 2}, requests.ConnectionError("down"), {"accepted": 1}]
    for op in ("a", "b", "c", "d", "e"):
        usage.record_call("youtube", op, "ok", 1, now=AT)

    assert usage.flush() == 3  # the middle batch was dropped, the others still went
    assert [len(c.args[0]) for c in client.post_usage.call_args_list] == [2, 2, 1]


def test_maybe_flush_waits_for_the_interval(monkeypatch):
    client = usage._client.return_value
    client.post_usage.return_value = {"accepted": 1}
    usage.record_call("youtube", "download", "ok", 1, now=AT)

    usage.maybe_flush()
    client.post_usage.assert_not_called()

    monkeypatch.setattr(usage, "_last_flush", usage._last_flush - usage.FLUSH_INTERVAL_SECONDS)
    usage.maybe_flush()
    client.post_usage.assert_called_once()


def test_record_call_derives_the_outcome_from_the_status(capsys):
    usage.record_call("essentia", "analyze", None, 5, status=429, internal=True, now=AT)

    assert json.loads(capsys.readouterr().out)["outcome"] == "rate_limited"


def test_the_app_client_follows_app_url_and_is_shared(monkeypatch):
    monkeypatch.setattr(usage, "_client", real_client)
    real_client.cache_clear()
    monkeypatch.setenv("APP_URL", "http://app.test:3000")

    client = real_getter()

    assert client is real_getter()
    assert client.base_url.rstrip("/") == "http://app.test:3000"
    real_client.cache_clear()
