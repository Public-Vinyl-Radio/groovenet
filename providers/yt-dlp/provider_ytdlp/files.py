"""Publishing what yt-dlp wrote: permissions, scratch cleanup, sizes."""

import os
import shutil

from .config import logger

LIBRARY_FILE_MODE = 0o644


def make_library_readable(path: str) -> None:
    """Set a published audio file to 0644 so other containers can read it.

    yt-dlp, ffmpeg temp files and Python's NamedTemporaryFile all create 0600
    files, and the app that attaches the file runs as another process. An explicit chmod
    keeps the result independent of the process umask. A failure is logged, not raised: the
    download itself already succeeded.
    """
    try:
        os.chmod(path, LIBRARY_FILE_MODE)
    except OSError as e:
        logger.warning(f"Could not make {path} world-readable: {e}")


def cleanup_download_directory(download_dir: str, track_id: str) -> None:
    try:
        for item in os.listdir(download_dir):
            item_path = os.path.join(download_dir, item)
            try:
                if os.path.isdir(item_path):
                    shutil.rmtree(item_path)
                    logger.info(f"Cleaned up directory: {item}")
                elif os.path.isfile(item_path):
                    os.unlink(item_path)
                    logger.info(f"Cleaned up file: {item}")
            except Exception as e:
                logger.warning(f"Could not clean up {item}: {e}")
        logger.info(f"Download directory cleanup completed for track {track_id}")
    except Exception as e:
        logger.error(f"Download directory cleanup failed: {e}")
        raise


def file_size(path: str) -> int:
    try:
        return os.path.getsize(path)
    except OSError:
        return 0
