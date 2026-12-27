"""Usage counters for the calls a provider or worker makes to outside services (#1520).

Mirrors the app's `outboundFetch` telemetry (#1517): every call is one JSON line
on stdout (`evt: "outbound"`, for Alloy → Loki) and one increment of an in-memory
counter keyed by `(hour, provider, op, source, outcome)`. The counters are POSTed
to `/api/telemetry/usage` in batches. Labels stay low-cardinality: `op` is a named
operation and only a host is ever logged, never a URL. Telemetry never raises into
a job; a batch that cannot be delivered is dropped with a warning.
"""

import json
import os
import re
import threading
import time
from datetime import UTC, datetime
from functools import lru_cache
from typing import Literal

from ..client import GroovenetClient
from .log import get_logger

Outcome = Literal["ok", "error", "rate_limited", "timeout"]

SOURCE = "pipeline"
FLUSH_INTERVAL_SECONDS = 60
MAX_BUCKETS_PER_POST = 500  # usageIngestBodySchema allows at most 500
POST_TIMEOUT_SECONDS = 10

_RATE_LIMIT = re.compile(r"\b429\b|too many requests|rate[ -]?limit", re.IGNORECASE)


@lru_cache(maxsize=1)
def _client(base_url: str) -> GroovenetClient:
    return GroovenetClient(base_url, timeout=30, client_name="worker")


def get_groovenet_client() -> GroovenetClient:
    """The app connection usage counters are posted with, from ``APP_URL``."""
    return _client(os.getenv("APP_URL", "http://app:3000"))


_lock = threading.Lock()
_buckets: dict[tuple[str, str, str, str, str], dict] = {}
_last_flush = time.monotonic()


def http_outcome(status: int) -> Outcome:
    """Same classification as the app: 429 is rate limited, 2xx/3xx is ok."""
    if status == 429:
        return "rate_limited"
    return "ok" if 200 <= status < 400 else "error"


def stderr_outcome(returncode: int, stderr: str | None) -> Outcome:
    """Classify a finished subprocess; a rate limit shows only in its stderr."""
    if returncode == 0:
        return "ok"
    return "rate_limited" if stderr and _RATE_LIMIT.search(stderr) else "error"


def error_outcome(error: BaseException) -> Outcome:
    """Classify an exception from a call that raised instead of returning."""
    names = {cls.__name__ for cls in type(error).__mro__}
    if names & {"TimeoutError", "TimeoutExpired", "Timeout"}:
        return "timeout"
    return "rate_limited" if _RATE_LIMIT.search(str(error)) else "error"


def _hour(now: datetime) -> str:
    return now.replace(minute=0, second=0, microsecond=0).isoformat()


def record_call(
    provider: str,
    op: str,
    outcome: Outcome | None,
    ms: float,
    *,
    host: str | None = None,
    method: str | None = None,
    status: int | None = None,
    bytes_written: int | None = None,
    internal: bool = False,
    now: datetime | None = None,
) -> None:
    """Log one call and add it to the counters. Never raises.

    `outcome` may be None for an HTTP call, in which case `status` decides it.
    """
    try:
        if outcome is None:
            outcome = http_outcome(int(status or 0))
        at = now or datetime.now(UTC)
        ms = max(0.0, float(ms))
        event: dict[str, object] = {
            "evt": "outbound",
            "provider": provider,
            "op": op,
            "source": SOURCE,
            "outcome": outcome,
            "ms": round(ms),
        }
        if method is not None:
            event["method"] = method
        if host is not None:
            event["host"] = host
        if status is not None:
            event["status"] = status
        if bytes_written is not None:
            event["bytes"] = bytes_written
        if internal:
            event["internal"] = True
        print(json.dumps(event), flush=True)

        key = (_hour(at), provider, op, SOURCE, outcome)
        with _lock:
            bucket = _buckets.setdefault(key, {"count": 0, "error_count": 0, "total_ms": 0.0, "max_ms": 0.0})
            bucket["count"] += 1
            bucket["error_count"] += 0 if outcome == "ok" else 1
            bucket["total_ms"] += ms
            bucket["max_ms"] = max(bucket["max_ms"], ms)
    except Exception as error:  # telemetry must not fail a job
        get_logger().warning("Could not record usage: %s", error)


def _drain() -> list[dict]:
    with _lock:
        drained = [
            {
                "hour": hour,
                "provider": provider,
                "op": op,
                "source": source,
                "outcome": outcome,
                "count": b["count"],
                "error_count": b["error_count"],
                "total_ms": round(b["total_ms"], 3),
                "max_ms": round(b["max_ms"], 3),
            }
            for (hour, provider, op, source, outcome), b in _buckets.items()
        ]
        _buckets.clear()
    return drained


def flush() -> int:
    """POST the buffered counters. A failed batch is dropped, never retried: the
    server adds to its rows, so resending could count a call twice. Returns the
    number of buckets the app accepted."""
    global _last_flush
    _last_flush = time.monotonic()
    buckets = _drain()
    accepted = 0
    for start in range(0, len(buckets), MAX_BUCKETS_PER_POST):
        batch = buckets[start : start + MAX_BUCKETS_PER_POST]
        try:
            result = get_groovenet_client().post_usage(batch, timeout=POST_TIMEOUT_SECONDS)
            accepted += int(result.get("accepted", 0))
        except Exception as error:
            get_logger().warning("Dropped %d usage buckets, the app did not take them: %s", len(batch), error)
    return accepted


def maybe_flush() -> None:
    """Flush when the interval has passed; called from the provider's loop."""
    if time.monotonic() - _last_flush >= FLUSH_INTERVAL_SECONDS:
        flush()
