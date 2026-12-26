"""Downloads this worker no longer runs (#1678, epic #1665).

Downloading moved into the provider containers (``providers.apple_music`` here, and the
yt-dlp provider image, ``providers/yt-dlp``), which claim their jobs from the app over REST. A ``download`` or
``apple-upgrade`` job can still reach ``download_queue`` from the release before the split,
or from an app that found no provider claiming. Nothing here can serve it, so it ends as a
failed job that says why, rather than waiting for a worker that will never take it.
"""

from ..config import logger
from ..redis_utils import update_job_status
from ..track_api import report_job_outcome
from ..types import JobData, JobResult

REASON = (
    "Downloads now run in the provider containers, and this job was queued on the shared queue "
    "they do not read. Queue it again (and start the downloads profile if no provider is running)."
)


def has_download_urls(job_data: JobData) -> bool:
    for key in ["apple_music_url", "youtube_url", "soundcloud_url"]:
        value = job_data.get(key)
        if isinstance(value, str) and value.strip():
            return True
    return False


def reject_legacy_download(job_data: JobData) -> JobResult:
    track_id = job_data["track_id"]
    friend_id = job_data["friend_id"]
    job_id = job_data.get("job_id")
    logger.warning("Job %s is a download this worker no longer runs; failing it", job_id)
    if job_id:
        update_job_status(job_id, "failed", 0, error=REASON)
        report_job_outcome(job_id)
    return {"success": False, "error": REASON, "track_id": track_id, "friend_id": friend_id}
