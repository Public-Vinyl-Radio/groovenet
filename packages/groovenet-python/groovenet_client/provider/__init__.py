"""The provider kit (design §3.8, epic #1665): a manifest and a ``fetch`` function become a provider.

``run`` is the whole loop of a download provider: it registers the manifest and sends a
heartbeat every 30 s from a thread (a download blocks the main loop for minutes, and the app
calls a provider down after 90 s of silence), long-polls the app for jobs, keeps each claimed
job's lease alive while ``fetch`` runs, reports the result, and on SIGTERM finishes the job in
hand and exits. A provider needs ``APP_URL``, a Groovenet token and one mounted directory,
never Postgres or Redis.

The rules the kit keeps for a provider (see ``groovenet_client.provider.testing``):

- ``fetch`` writes only under ``ctx.output_dir``, and every file in its result is named by a
  path relative to it with no ``..``; a result that breaks this is replaced by a failure.
- every claimed job gets a result, also when ``fetch`` raises.
- the lease is renewed from a thread well inside ``lease_seconds``; a 409 sets ``ctx.lost``.
"""

import logging
import os
import signal
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..client import GroovenetApiError, GroovenetClient
from ..providers import (
    PROVIDER_CONTRACT_VERSION,
    FetchResult,
    ProviderError,
    ProviderErrorCode,
    ProviderHealth,
    ProviderHeartbeat,
    ProviderJob,
    ProviderManifest,
)

logger = logging.getLogger("groovenet_client.provider")

#: Seconds between heartbeats. The app calls a provider down after 90 s of silence.
HEARTBEAT_INTERVAL = 30
#: Longest the claim request is held open by the app (its cap is 15 s).
CLAIM_WAIT = 10
#: Seconds a request to the app may take besides any long-poll wait.
REQUEST_TIMEOUT = 15
#: Seconds to wait before asking again after the app could not be reached.
CLAIM_BACKOFF = 5
#: Seconds between repeats of the same "could not claim" warning.
CLAIM_WARNING_INTERVAL = 300

DEFAULT_INCOMING_DIR = "/app/incoming"
DEFAULT_ALIVE_FILE = "/tmp/provider-alive"


class FetchFailed(Exception):
    """Raise from ``fetch`` to fail the job with the contract's error code."""

    def __init__(self, code: ProviderErrorCode, message: str, retryable: bool = False):
        super().__init__(message)
        self.code: ProviderErrorCode = code
        self.retryable = retryable


def failed_result(error: FetchFailed) -> FetchResult:
    provider_error: ProviderError = {"code": error.code, "message": str(error), "retryable": error.retryable}
    return {"status": "failed", "error": provider_error, "files": []}


@dataclass
class JobContext:
    """What ``fetch`` gets besides the job: where to write, a log, progress and the lease."""

    job: ProviderJob
    output_dir: str
    logs: list[str] = field(default_factory=list)
    progress: float = 5
    lost: bool = False

    def log(self, line: str) -> None:
        self.logs.append(line)


class LeaseKeeper:
    """Renews a job's lease from a thread while ``fetch`` blocks the loop.

    Progress is the renewal: the app extends the lease on every call. A 409 means the lease is
    gone (it ran out and the job was queued again). The thread has its own client: a
    ``requests.Session`` is not shared across threads.
    """

    def __init__(self, ctx: JobContext, client: GroovenetClient):
        self.ctx = ctx
        self.client = client
        self.interval = max(1.0, ctx.job["lease_seconds"] / 3)
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name=f"lease-{ctx.job['job_id']}", daemon=True)

    def _run(self) -> None:
        while not self._stop.wait(self.interval):
            self.renew()

    def renew(self, log: list[str] | None = None) -> None:
        job_id = self.ctx.job["job_id"]
        payload: Any = {"progress": self.ctx.progress}
        if log:
            payload["log"] = log
        try:
            self.client.report_provider_progress(job_id, payload, timeout=REQUEST_TIMEOUT)
        except GroovenetApiError as error:
            if error.status == 409:
                self.ctx.lost = True
                logger.warning("Lease on job %s is gone; the app has queued it again", job_id)
            else:
                logger.warning("Could not renew the lease on job %s: %s", job_id, error)
        except Exception as error:
            logger.warning("Could not renew the lease on job %s: %s", job_id, error)

    def __enter__(self) -> "LeaseKeeper":
        self.renew()
        self._thread.start()
        return self

    def __exit__(self, *_exc: object) -> None:
        self._stop.set()
        self._thread.join(timeout=self.interval)


def check_result_paths(result: FetchResult, output_dir: str) -> None:
    """Raise ``FetchFailed`` unless every file is a relative path that stays inside ``output_dir``."""
    root = Path(output_dir).resolve()
    for file in result.get("files", []):
        path = file["path"]
        if not path or os.path.isabs(path) or ".." in Path(path).parts:
            raise FetchFailed("internal", f"The result names a path outside the output directory: {path!r}")
        if not (root / path).resolve().is_relative_to(root):
            raise FetchFailed("internal", f"The result names a path outside the output directory: {path!r}")


FetchFn = Callable[[ProviderJob, JobContext], FetchResult]


def run_job(
    job: ProviderJob,
    fetch: FetchFn,
    client: GroovenetClient,
    keeper_client: GroovenetClient,
    incoming_dir: str,
    on_error: Callable[[BaseException], None] | None = None,
) -> FetchResult:
    """Run one claimed job and report its result. Never raises: a bad job must not stop the loop."""
    job_id = job["job_id"]
    output_dir = os.path.join(incoming_dir, job["output"]["dir"])
    ctx = JobContext(job=job, output_dir=output_dir)
    logger.info("Claimed job %s (attempt %s)", job_id, job["attempt"])
    result: FetchResult
    with LeaseKeeper(ctx, keeper_client) as keeper:
        ctx.progress = 30
        try:
            if job["contract"] != PROVIDER_CONTRACT_VERSION:
                raise FetchFailed("invalid_job", f"This provider speaks contract {PROVIDER_CONTRACT_VERSION}")
            os.makedirs(output_dir, exist_ok=True)
            result = fetch(job, ctx)
            check_result_paths(result, output_dir)
        except FetchFailed as error:
            logger.warning("Job %s failed: %s", job_id, error)
            ctx.log(f"FAILED: {error}")
            result = failed_result(error)
        except Exception as error:  # a bug here must still end the job, not strand it
            if on_error:
                on_error(error)
            logger.exception("Job %s crashed", job_id)
            ctx.log(f"ERROR: {error}")
            result = failed_result(FetchFailed("internal", str(error)))
        ctx.progress = 90
        if not ctx.lost:
            keeper.renew(ctx.logs[:])
    try:
        outcome = client.report_provider_result(job_id, result, timeout=60)
        logger.info("Job %s reported: %s", job_id, outcome["outcome"])
    except GroovenetApiError as error:
        if error.status == 409:
            logger.warning("Job %s was queued again while it ran; its result was refused", job_id)
        else:
            logger.error("Could not report the result of job %s: %s", job_id, error)
            if on_error:
                on_error(error)
    except Exception as error:
        logger.error("Could not report the result of job %s: %s", job_id, error)
        if on_error:
            on_error(error)
    return result


def heartbeat_of(manifest: ProviderManifest, health: Callable[[], ProviderHealth] | None) -> ProviderHeartbeat:
    heartbeat: Any = {**manifest, "health": health() if health else {"state": "ok"}}
    return heartbeat


def send_heartbeat(
    client: GroovenetClient, manifest: ProviderManifest, health: Callable[[], ProviderHealth] | None
) -> bool:
    """One heartbeat. Best-effort: an older app has no route for it, and it must never affect a download."""
    try:
        response = client.register_provider(manifest["id"], heartbeat_of(manifest, health), timeout=10)
    except Exception as error:
        logger.warning("Provider heartbeat for %s failed: %s", manifest["id"], error)
        return False
    if not response["contract_supported"]:
        logger.warning(
            "The app does not speak provider contract %s (it speaks %s); %s will not be routed",
            PROVIDER_CONTRACT_VERSION,
            response["supported_contract"],
            manifest["id"],
        )
    return True


def touch(path: str) -> None:
    try:
        Path(path).touch()
    except OSError as error:
        logger.warning("Could not touch %s: %s", path, error)


def run(
    manifest: ProviderManifest,
    fetch: FetchFn,
    health: Callable[[], ProviderHealth] | None = None,
    *,
    app_url: str | None = None,
    incoming_dir: str | None = None,
    alive_file: str | None = None,
    client_name: str = "provider",
    client_factory: Callable[[], GroovenetClient] | None = None,
    stop: threading.Event | None = None,
    tick: Callable[[], None] | None = None,
    on_stop: Callable[[], None] | None = None,
    on_error: Callable[[BaseException], None] | None = None,
    install_signal_handlers: bool = True,
    heartbeat_interval: float = HEARTBEAT_INTERVAL,
    claim_wait: int = CLAIM_WAIT,
) -> None:
    """Run a provider until ``stop`` is set (or SIGTERM/SIGINT): heartbeat, claim, fetch, report.

    ``tick`` runs once per pass of the loop and ``on_stop`` once on the way out (flush counters
    there). ``on_error`` is told of every unexpected exception (for Sentry).
    """
    url = app_url or os.getenv("APP_URL", "http://app:3000")
    incoming = incoming_dir or os.getenv("PROVIDER_INCOMING_DIR", DEFAULT_INCOMING_DIR)
    alive = alive_file or os.getenv("PROVIDER_ALIVE_FILE", DEFAULT_ALIVE_FILE)
    stop = stop or threading.Event()

    def new_client() -> GroovenetClient:
        if client_factory:
            return client_factory()
        return GroovenetClient(url, timeout=REQUEST_TIMEOUT, client_name=client_name)

    if install_signal_handlers:
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, lambda *_: stop.set())

    def heartbeat_loop() -> None:
        # Its own client: a Session is not shared across threads.
        client = new_client()
        while True:
            send_heartbeat(client, manifest, health)
            touch(alive)
            if stop.wait(heartbeat_interval):
                return

    threading.Thread(target=heartbeat_loop, name="provider-heartbeat", daemon=True).start()

    client = new_client()
    keeper_client = new_client()
    provider_id = manifest["id"]
    last_warning = float("-inf")
    logger.info("Provider %s started, waiting for jobs", provider_id)
    while not stop.is_set():
        if tick:
            tick()
        try:
            job = client.next_provider_job(provider_id, claim_wait, timeout=claim_wait + REQUEST_TIMEOUT)
        except Exception as error:
            # An older app has no route for this. Say so now and then, not on every pass.
            if time.monotonic() - last_warning > CLAIM_WARNING_INTERVAL:
                last_warning = time.monotonic()
                logger.warning("Could not claim %s jobs from the app: %s", provider_id, error)
            stop.wait(CLAIM_BACKOFF)
            continue
        if job is not None:
            run_job(job, fetch, client, keeper_client, incoming, on_error)
    logger.info("Provider %s stopping", provider_id)
    if on_stop:
        on_stop()
