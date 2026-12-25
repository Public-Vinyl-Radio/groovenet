"""Claim download jobs from the app over REST and run them (#1677, epic #1665).

The app routes a download to ``download_queue:<provider>`` when a provider that is
claiming accepts one of the track's links. This worker asks for those jobs through
``POST /api/providers/{id}/jobs/next`` (a lease, not a pop: a worker killed mid-download
loses the lease and the app queues the job again), downloads with the same gamdl and
yt-dlp code as ever into its own incoming directory, and reports the files. The app
validates and attaches them, writes the job record and reports the outcome; the worker
does none of that for these jobs.

Jobs the previous release queued on ``download_queue`` are still taken by ``BRPOP`` in
``main``, and run through ``download_audio`` unchanged.
"""

import os
import re
import shutil
import threading
import time
from functools import lru_cache
from typing import Any

from groovenet_client import GroovenetApiError, GroovenetClient
from groovenet_client.providers import FetchResult, ProviderError, ProviderErrorCode, ProviderJob

from .app_api import get_groovenet_client
from .audio_utils import cleanup_download_directory, make_library_readable
from .config import logger
from .jobs.download import download_with_gamdl, download_with_ytdlp
from .observability import capture_exception
from .providers import APPLE_MUSIC_ID, YT_DLP_ID

DOWNLOAD_DIR = "/app/downloads"
#: The audio volume's scratch area for providers. The app reads each job's files from
#: here, validates them and moves them into the library.
INCOMING_ROOT = "/app/audio/.incoming"

#: Seconds a request to the app may take besides any long-poll wait.
REQUEST_TIMEOUT = 15

_last_claim_warning = float("-inf")


class FetchFailed(Exception):
    """A download that did not produce a file, with the contract's code for why."""

    def __init__(self, code: ProviderErrorCode, message: str, retryable: bool = False):
        super().__init__(message)
        self.code = code
        self.retryable = retryable


def classify_error(message: str) -> tuple[ProviderErrorCode, bool]:
    """The contract's error code for a downloader's message, and whether trying again could help."""
    text = message.lower()
    if "rate limit" in text or "429" in text or "too many requests" in text:
        return "rate_limited", True
    if "timed out" in text or "timeout" in text:
        return "timeout", True
    if "subscription" in text:
        return "subscription_required", False
    if "authentication" in text or "sign in" in text or "signed out" in text or "cookie" in text:
        return "auth_required", False
    if "region" in text:
        return "region_unavailable", False
    if "not found" in text or "unsupported" in text or "unavailable" in text:
        return "not_found", False
    return "internal", False


def _safe_name(track_id: str) -> str:
    """A track id as a file name: the same characters the app allows in a library path."""
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", track_id).lstrip(".")
    return cleaned or "_"


def fetch(job: ProviderJob, log_sink: list[str]) -> FetchResult:
    """Download the job's source into its output directory and describe what arrived."""
    provider = job["provider"]
    source = job["source"]
    if source is None or not job["target"]["tracks"]:
        raise FetchFailed("invalid_job", "The job names no source to download")
    track = job["target"]["tracks"][0]
    track_id = track["track_id"]
    url = source["url"]
    fallback_info: dict[str, str] = {}

    os.makedirs(DOWNLOAD_DIR, exist_ok=True)
    log_sink.append(f"Attempting {provider} for {source['link_kind']}: {url}")
    try:
        if provider == APPLE_MUSIC_ID:
            # Every setting the job carries is a job field the downloader already reads.
            settings: Any = {**job["options"], "track_id": track_id, "friend_id": job["target"]["friend_id"]}
            downloaded = download_with_gamdl(
                url, DOWNLOAD_DIR, track_id, settings, log_sink=log_sink, fallback_info=fallback_info
            )
        elif provider == YT_DLP_ID:
            downloaded = download_with_ytdlp(url, DOWNLOAD_DIR, track_id, log_sink=log_sink)
        else:
            raise FetchFailed("invalid_job", f"This worker does not run provider {provider}")
    except FetchFailed:
        raise
    except Exception as error:
        message = str(error)
        code, retryable = classify_error(message)
        raise FetchFailed(code, message, retryable) from error
    if not downloaded:
        raise FetchFailed("internal", "The downloader produced no file")

    output_dir = os.path.join(INCOMING_ROOT, provider, job["output"]["dir"])
    os.makedirs(output_dir, exist_ok=True)
    extension = os.path.splitext(downloaded)[1]
    name = f"{_safe_name(track_id)}{extension}"
    destination = os.path.join(output_dir, name)
    shutil.move(downloaded, destination)
    make_library_readable(destination)
    try:
        cleanup_download_directory(DOWNLOAD_DIR, track_id)
    except Exception as error:
        logger.warning("Download directory cleanup failed (non-critical): %s", error)

    result: FetchResult = {
        "status": "completed",
        "files": [
            {
                "path": name,
                "track_id": track_id,
                "format": extension.lstrip(".").lower(),
                "bytes": os.path.getsize(destination),
            }
        ],
        "source": {"url": url},
    }
    if fallback_info.get("fallback") == "aac" and provider == APPLE_MUSIC_ID:
        # A yt-dlp file after a failed AAC retry did not fall back from lossless.
        result["quality_fallback"] = {
            "requested": "lossless",
            "delivered": "aac",
            "reason": fallback_info.get("fallback_reason", "download_error"),
        }
    return result


def failed(error: FetchFailed) -> FetchResult:
    provider_error: ProviderError = {"code": error.code, "message": str(error), "retryable": error.retryable}
    return {"status": "failed", "error": provider_error, "files": []}


class LeaseKeeper:
    """Renews a job's lease from a thread while a download blocks the worker for minutes.

    Progress is the renewal: the app extends the lease on every call. A 409 means the lease
    is gone (it ran out and the job was queued again); ``lost`` says so, and the result,
    when it arrives, is refused the same way. The thread has its own client: a
    ``requests.Session`` is not shared across threads.
    """

    def __init__(self, job: ProviderJob, client: GroovenetClient):
        self.job_id = job["job_id"]
        self.interval = max(1.0, job["lease_seconds"] / 3)
        self.client = client
        self.progress = 5
        self.lost = False
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name=f"lease-{self.job_id}", daemon=True)

    def _run(self) -> None:
        while not self._stop.wait(self.interval):
            self.renew()

    def renew(self, log: list[str] | None = None) -> None:
        payload: Any = {"progress": self.progress}
        if log:
            payload["log"] = log
        try:
            self.client.report_provider_progress(self.job_id, payload, timeout=REQUEST_TIMEOUT)
        except GroovenetApiError as error:
            if error.status == 409:
                self.lost = True
                logger.warning("Lease on job %s is gone; the app has queued it again", self.job_id)
            else:
                logger.warning("Could not renew the lease on job %s: %s", self.job_id, error)
        except Exception as error:
            logger.warning("Could not renew the lease on job %s: %s", self.job_id, error)

    def __enter__(self) -> "LeaseKeeper":
        self.renew()
        self._thread.start()
        return self

    def __exit__(self, *_exc: object) -> None:
        self._stop.set()
        self._thread.join(timeout=self.interval)


@lru_cache(maxsize=1)
def _keeper_client(base_url: str) -> GroovenetClient:
    """The lease thread's own client: a ``requests.Session`` is not shared across threads."""
    return GroovenetClient(base_url, timeout=REQUEST_TIMEOUT, client_name="worker")


def run_provider_job(job: ProviderJob, client: GroovenetClient, keeper_client: GroovenetClient) -> None:
    """Run one claimed job and report its result. Never raises: a bad job must not stop the worker."""
    job_id = job["job_id"]
    logger.info("Claimed %s job %s (attempt %s)", job["provider"], job_id, job["attempt"])
    log_sink: list[str] = []
    result: FetchResult
    with LeaseKeeper(job, keeper_client) as keeper:
        keeper.progress = 30
        try:
            result = fetch(job, log_sink)
        except FetchFailed as error:
            logger.warning("Job %s failed: %s", job_id, error)
            log_sink.append(f"FAILED with {job['provider']}: {error}")
            result = failed(error)
        except Exception as error:  # a bug here must still end the job, not strand it
            capture_exception(error)
            logger.exception("Job %s crashed", job_id)
            log_sink.append(f"ERROR: {error}")
            result = failed(FetchFailed("internal", str(error)))
        keeper.progress = 90
        if not keeper.lost:
            keeper.renew(log_sink[:])
    try:
        outcome = client.report_provider_result(job_id, result, timeout=60)
        logger.info("Job %s reported: %s", job_id, outcome["outcome"])
    except GroovenetApiError as error:
        if error.status == 409:
            logger.warning("Job %s was queued again while it ran; its result was refused", job_id)
        else:
            logger.error("Could not report the result of job %s: %s", job_id, error)
            capture_exception(error)
    except Exception as error:
        logger.error("Could not report the result of job %s: %s", job_id, error)
        capture_exception(error)


def claim_provider_jobs() -> bool:
    """Run one job from each built-in provider's queue, if there is one. True when any ran."""
    global _last_claim_warning
    client = get_groovenet_client()
    keeper_client = _keeper_client(os.getenv("APP_URL", "http://app:3000"))
    ran = False
    for provider_id in (APPLE_MUSIC_ID, YT_DLP_ID):
        try:
            job = client.next_provider_job(provider_id, 0, timeout=REQUEST_TIMEOUT)
        except Exception as error:
            # An older app has no route for this; the BRPOP path still serves it. Say so
            # now and then, not on every pass.
            if time.monotonic() - _last_claim_warning > 300:
                _last_claim_warning = time.monotonic()
                logger.warning("Could not claim %s jobs from the app: %s", provider_id, error)
            continue
        if job is not None:
            run_provider_job(job, client, keeper_client)
            ran = True
    return ran
