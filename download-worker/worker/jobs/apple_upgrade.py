"""Swap a YouTube or SoundCloud file for the track's Apple Music version (#1053).

The track keeps playing its current file until the Apple one is safe:

1. download into a scratch directory of its own, never over the old file;
2. probe it, and refuse anything ffprobe cannot read as audio;
3. publish it beside the old file under a name that cannot collide with it;
4. only then point the track at it through the app, and
5. only after the app accepted the swap delete the old file.

Any failure before step 4 leaves the track exactly as it was and removes what
this job wrote. A failure after it (deleting the old file) is not a failed job:
the swap happened, and the orphan scan lists the leftover.
"""

import os
import shutil
import time
import traceback

from ..app_api import get_groovenet_client
from ..audio_utils import make_library_readable, probe_audio_file
from ..config import logger
from ..observability import capture_exception
from ..redis_utils import append_job_logs, enqueue_analyze_job, update_job_status
from ..track_api import report_job_outcome
from ..types import JobData, JobResult
from .download import download_with_gamdl

DOWNLOAD_DIR = "/app/downloads"


def _audio_dir() -> str:
    return os.environ.get("AUDIO_DIR", "/app/audio")


class UpgradeError(Exception):
    """A job that cannot proceed. The message is what the track page shows."""


def _bare_filename(value: object) -> str:
    """A library file name with no directory part, or '' for anything else."""
    if not isinstance(value, str):
        return ""
    name = value.strip()
    if not name or name != os.path.basename(name) or name in {".", ".."}:
        return ""
    return name


def _remove_quietly(path: str) -> None:
    try:
        if os.path.isdir(path):
            shutil.rmtree(path, ignore_errors=True)
        elif os.path.exists(path):
            os.unlink(path)
    except OSError as e:
        logger.warning(f"Could not remove {path}: {e}")


def upgrade_to_apple(job_data: JobData) -> JobResult:
    track_id = job_data["track_id"]
    friend_id = job_data["friend_id"]
    job_id = job_data.get("job_id", f"{track_id}_{int(time.time())}")
    log_sink: list[str] = []
    audio_dir = _audio_dir()
    scratch_dir = os.path.join(DOWNLOAD_DIR, f"upgrade-{job_id}")
    published_path: str | None = None
    swapped = False

    logger.info(f"Starting Apple Music upgrade job {job_id} for track {track_id}")
    update_job_status(job_id, "processing", 5)

    try:
        apple_url = (job_data.get("apple_music_url") or "").strip()
        old_name = _bare_filename(job_data.get("local_audio_url"))
        if not apple_url:
            raise UpgradeError("The track has no Apple Music link")
        if not old_name:
            raise UpgradeError("The track has no local file to upgrade")

        os.makedirs(scratch_dir, exist_ok=True)
        os.makedirs(audio_dir, exist_ok=True)

        # Only the Apple URL is ever tried: the old file is already the YouTube one.
        log_sink.append(f"Downloading the Apple Music version: {apple_url}")
        update_job_status(job_id, "processing", 10)
        append_job_logs(job_id, log_sink)
        log_sink.clear()
        fallback_info: dict[str, str] = {}
        try:
            downloaded = download_with_gamdl(
                apple_url, scratch_dir, track_id, job_data, log_sink=log_sink, fallback_info=fallback_info
            )
        finally:
            append_job_logs(job_id, log_sink)
            log_sink.clear()
        if not downloaded:
            raise UpgradeError("Apple Music did not return a file")

        update_job_status(job_id, "processing", 60)
        probed = probe_audio_file(downloaded)
        log_sink.append(f"Probed {os.path.basename(downloaded)}: {probed['codec']}, {probed['duration']:.1f}s")

        # A name of its own, so a same-extension download never lands on the old file.
        new_name = f"{track_id}-apple{os.path.splitext(downloaded)[1].lower()}"
        if new_name == old_name:
            raise UpgradeError("The track already uses this Apple Music file")
        published_path = os.path.join(audio_dir, new_name)
        partial_path = f"{published_path}.part"
        shutil.move(downloaded, partial_path)
        os.replace(partial_path, published_path)
        make_library_readable(published_path)
        log_sink.append(f"Kept {old_name} and wrote {new_name} beside it")

        update_job_status(job_id, "processing", 75)
        # Fatal on purpose: if the app does not take the swap, the old file stays primary.
        get_groovenet_client().update_track(
            {
                "track_id": track_id,
                "friend_id": friend_id,
                "local_audio_url": new_name,
                "audio_source": "apple_music",
            }
        )
        swapped = True
        update_job_status(job_id, "processing", 85)

        old_path = os.path.join(audio_dir, old_name)
        old_removed = False
        try:
            if os.path.exists(old_path):
                os.unlink(old_path)
                old_removed = True
                log_sink.append(f"Removed the old file {old_name}")
        except OSError as e:
            logger.warning(f"Swapped to {new_name} but could not remove {old_name}: {e}")
            log_sink.append(f"WARNING: switched to {new_name} but could not remove {old_name}: {e}")

        # Same as a download: the new file gets its own analyze-local job.
        analysis_job_id = None
        try:
            analysis_job_id = enqueue_analyze_job(track_id, friend_id, new_name)
            log_sink.append(f"Queued analysis job {analysis_job_id}")
        except Exception as e:
            capture_exception(e)
            log_sink.append(f"ERROR: Failed to enqueue analysis job: {e}")
        append_job_logs(job_id, log_sink)
        log_sink.clear()
        analysis_error = None if analysis_job_id else "Failed to enqueue analysis job"

        _remove_quietly(scratch_dir)

        result: JobResult = {
            "success": True,
            "track_id": track_id,
            "friend_id": friend_id,
            "local_audio_url": new_name,
            "previous_audio_url": old_name,
            "old_file_removed": old_removed,
            "downloader": "gamdl",
            "source_url_key": "apple_music_url",
            "analysis_status": "failed" if analysis_error else "queued",
            **fallback_info,
        }
        if analysis_job_id:
            result["analysis_job_id"] = analysis_job_id
        if analysis_error:
            result["analysis_error"] = analysis_error
        update_job_status(job_id, "completed", 100, result=result, analysis_error=analysis_error)
        report_job_outcome(job_id)
        return result

    except Exception as e:
        # Before the swap, undo what this job wrote; after it the new file is the track's.
        if not swapped and published_path:
            _remove_quietly(published_path)
            _remove_quietly(f"{published_path}.part")
        _remove_quietly(scratch_dir)
        if not isinstance(e, UpgradeError):
            capture_exception(e)
        message = str(e) or e.__class__.__name__
        error_msg = f"Apple Music upgrade failed: {message}. The existing file was kept."
        logger.error(f"Job {job_id} failed: {error_msg}")
        log_sink.append(f"ERROR: {error_msg}")
        if not isinstance(e, UpgradeError):
            log_sink.append(traceback.format_exc())
        append_job_logs(job_id, log_sink)
        update_job_status(job_id, "failed", 0, error=error_msg)
        report_job_outcome(job_id)
        return {"success": False, "error": error_msg, "track_id": track_id, "friend_id": friend_id}
