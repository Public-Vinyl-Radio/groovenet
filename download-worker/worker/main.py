import json
import time
import traceback
from collections.abc import Callable

import redis

from .config import BRPOP_TIMEOUT, HEARTBEAT_KEY, HEARTBEAT_TTL, WRAPPER_CHECK_INTERVAL, logger, redis_conn
from .jobs.analyze import analyze_local_audio
from .jobs.apple_upgrade import upgrade_to_apple
from .jobs.cover_art import extract_embedded_cover_art, extract_embedded_cover_art_album
from .jobs.download import download_audio, has_download_urls
from .jobs.duration import fix_duration
from .observability import capture_exception, init_sentry
from .provider_jobs import claim_provider_jobs
from .providers import record_wrapper_session, start_heartbeat_thread
from .redis_utils import write_wrapper_status
from .types import JobData, JobResult
from .usage import flush, maybe_flush

QUEUE_KEY = "download_queue"

JobHandler = Callable[[JobData], JobResult]

#: Explicit job types, keyed by the aliases the queue may use. Anything not
#: listed here falls through to :func:`select_handler`'s content-based routing.
JOB_HANDLERS: dict[str, JobHandler] = {
    "apple-upgrade": upgrade_to_apple,
    "apple_upgrade": upgrade_to_apple,
    "fix-duration": fix_duration,
    "fix_duration": fix_duration,
    "analyze-local": analyze_local_audio,
    "analyze_local": analyze_local_audio,
    "extract-cover-art-album": extract_embedded_cover_art_album,
    "extract_cover_art_album": extract_embedded_cover_art_album,
    "extract-cover-art": extract_embedded_cover_art,
    "extract_cover_art": extract_embedded_cover_art,
}


def normalize_job_type(job: JobData) -> str:
    """Job type as the dispatch table keys it, defaulting to ``download``."""
    return str(job.get("job_type", "download")).strip().lower()


def select_handler(job: JobData) -> JobHandler:
    """Pick the handler for a job.

    An explicit job_type wins. Otherwise a job that names local audio but no
    remote URL is analyzed in place rather than sent to the downloader.
    """
    handler = JOB_HANDLERS.get(normalize_job_type(job))
    if handler is not None:
        return handler

    if job.get("local_audio_url") and not has_download_urls(job):
        logger.info(
            "No remote URLs for job %s; using local audio analysis",
            job.get("job_id"),
        )
        return analyze_local_audio

    return download_audio


def verify_redis() -> bool:
    """Ping Redis once at startup. False means the worker should not start."""
    try:
        redis_conn.ping()
        logger.info("Redis connection successful")
        queue_length = redis_conn.llen(QUEUE_KEY)
        logger.info(f"Current queue length: {queue_length}")
        return True
    except Exception as e:
        logger.error(f"Redis connection failed: {e}")
        return False


def write_heartbeat() -> None:
    """Refresh the liveness key the container HEALTHCHECK reads.

    brpop wakes at least every BRPOP_TIMEOUT seconds, so this stays fresh while
    the loop is alive. A failure here must not take the worker down.
    """
    try:
        redis_conn.set(HEARTBEAT_KEY, int(time.time()), ex=HEARTBEAT_TTL)
    except Exception as hb_err:
        logger.warning(f"Failed to write heartbeat: {hb_err}")


def process_job(job_json: str) -> JobResult | None:
    """Parse one queue payload and run its handler.

    Job-level failures are logged and swallowed so one bad job cannot stop the
    worker; the return value is the handler's result, or None on failure.
    """
    try:
        job = json.loads(job_json)
        result = select_handler(job)(job)
        logger.info(f"Job {job.get('job_id')} completed with result: {result}")
        return result
    except json.JSONDecodeError as e:
        logger.error(f"Failed to parse job JSON: {e}")
        return None
    except Exception as e:
        logger.error(f"Job processing failed: {e}")
        logger.error(traceback.format_exc())
        capture_exception(e)
        return None


def run_once() -> None:
    """One pass of the worker loop: heartbeat, wait for a job, handle it."""
    write_heartbeat()
    refresh_wrapper_status()

    # Downloads the app routed to a provider queue (#1677) are claimed over REST. A job
    # takes minutes, so go round again at once instead of waiting on the list.
    if claim_provider_jobs():
        maybe_flush()
        return

    logger.info("Waiting for jobs...")
    job_data = redis_conn.brpop(QUEUE_KEY, timeout=BRPOP_TIMEOUT)

    if job_data:
        _, job_json = job_data
        logger.info(f"Received job: {job_json}")
        process_job(job_json)
    maybe_flush()


_last_wrapper_check = float("-inf")  # never checked; monotonic() can be small on a fresh boot


def probe_wrapper() -> None:
    from .wrapper import session_state, wrapper_url

    global _last_wrapper_check
    url = wrapper_url()
    if url:
        _last_wrapper_check = time.monotonic()
        state = session_state(url)
        write_wrapper_status(state)
        record_wrapper_session(state)
        if state == "signed_in":
            logger.info("Wrapper v2 1.0.0 amd64 session is ready")
        else:
            logger.warning("Lossless unavailable: Wrapper v2 session is %s", state.replace("_", " "))


def refresh_wrapper_status() -> None:
    """Re-check the session at most every WRAPPER_CHECK_INTERVAL seconds.

    Apple can end a session at any time, so the status the app shows must not wait
    for a download to find out. An install without the wrapper does nothing here.
    """
    if time.monotonic() - _last_wrapper_check >= WRAPPER_CHECK_INTERVAL:
        probe_wrapper()


def main() -> None:
    init_sentry()
    logger.info("Starting download worker...")
    logger.info(f"Connecting to Redis: {redis_conn.connection_pool.connection_kwargs}")

    probe_wrapper()
    if not verify_redis():
        return
    start_heartbeat_thread()

    while True:
        try:
            run_once()
        except redis.ConnectionError as e:
            logger.error(f"Redis connection error: {e}")
            time.sleep(5)
        except KeyboardInterrupt:
            logger.info("Worker stopped by user")
            flush()
            break
        except Exception as e:
            logger.error(f"Unexpected error: {e}")
            logger.error(traceback.format_exc())
            capture_exception(e)
            time.sleep(1)


if __name__ == "__main__":
    main()
