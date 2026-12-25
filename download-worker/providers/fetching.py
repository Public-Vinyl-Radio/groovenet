"""What every download provider does around its downloader (#1678, epic #1665).

A provider's downloader (gamdl, yt-dlp) writes a file into a scratch directory. This turns
that into the contract's result: the file moves into ``ctx.output_dir`` (the provider's own
``.incoming/<provider>/<job dir>/``, which is all the provider has mounted) and is described
in the ``FetchResult``. The app then validates it, places it in the library, writes the
track and queues analysis; none of that happens here.
"""

import os
import re
import shutil
from collections.abc import Callable
from typing import Any

from common.config import logger
from groovenet_client.provider import FetchFailed, FetchFn, JobContext
from groovenet_client.providers import FetchResult, ProviderErrorCode, ProviderJob

from .files import cleanup_download_directory, make_library_readable

#: Scratch space for a download in progress; a volume on disk, since lossless albums are large.
DOWNLOAD_DIR = os.getenv("PROVIDER_DOWNLOAD_DIR", "/app/downloads")

#: A downloader: (url, scratch dir, track id, job options, log, fallback info) -> the file written, or None.
Downloader = Callable[[str, str, str, dict[str, Any], list[str], dict[str, str]], str | None]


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


def safe_name(track_id: str) -> str:
    """A track id as a file name: the same characters the app allows in a library path."""
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", track_id).lstrip(".")
    return cleaned or "_"


def make_fetch(download: Downloader, *, reports_fallback: bool = False) -> FetchFn:
    """The provider's ``fetch`` for the kit, given its downloader.

    ``reports_fallback`` is for a downloader that can fall back from lossless to AAC and says
    so in ``fallback_info``; the result then carries ``quality_fallback``.
    """

    def fetch(job: ProviderJob, ctx: JobContext) -> FetchResult:
        source = job["source"]
        if source is None or not job["target"]["tracks"]:
            raise FetchFailed("invalid_job", "The job names no source to download")
        track_id = job["target"]["tracks"][0]["track_id"]
        url = source["url"]
        fallback_info: dict[str, str] = {}
        # Every setting the job carries is a job field the downloader already reads.
        settings = {**job["options"], "track_id": track_id, "friend_id": job["target"]["friend_id"]}

        os.makedirs(DOWNLOAD_DIR, exist_ok=True)
        ctx.log(f"Attempting {job['provider']} for {source['link_kind']}: {url}")
        try:
            downloaded = download(url, DOWNLOAD_DIR, track_id, settings, ctx.logs, fallback_info)
        except FetchFailed:
            raise
        except Exception as error:
            message = str(error)
            code, retryable = classify_error(message)
            raise FetchFailed(code, message, retryable) from error
        if not downloaded:
            raise FetchFailed("internal", "The downloader produced no file")

        extension = os.path.splitext(downloaded)[1]
        name = f"{safe_name(track_id)}{extension}"
        destination = os.path.join(ctx.output_dir, name)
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
        if reports_fallback and fallback_info.get("fallback") == "aac":
            result["quality_fallback"] = {
                "requested": "lossless",
                "delivered": "aac",
                "reason": fallback_info.get("fallback_reason", "download_error"),
            }
        return result

    return fetch
