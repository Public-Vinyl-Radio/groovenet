"""Finding what a downloader wrote, and publishing it (shared by every provider)."""

import os
import shutil

from .log import get_logger

AUDIO_EXTENSIONS = (".m4a", ".mp3", ".aac", ".flac")
LIBRARY_FILE_MODE = 0o644


def make_library_readable(path: str) -> None:
    """Set a published audio file to 0644 so other containers can read it.

    gamdl, ffmpeg temp files and Python's NamedTemporaryFile all create 0600
    files, and the app that attaches the file runs as another process. An explicit chmod
    keeps the result independent of the process umask. A failure is logged, not raised: the
    download itself already succeeded.
    """
    try:
        os.chmod(path, LIBRARY_FILE_MODE)
    except OSError as e:
        get_logger().warning(f"Could not make {path} world-readable: {e}")


def cleanup_download_directory(download_dir: str, track_id: str) -> None:
    try:
        for item in os.listdir(download_dir):
            item_path = os.path.join(download_dir, item)
            try:
                if os.path.isdir(item_path):
                    shutil.rmtree(item_path)
                    get_logger().info(f"Cleaned up directory: {item}")
                elif os.path.isfile(item_path):
                    os.unlink(item_path)
                    get_logger().info(f"Cleaned up file: {item}")
            except Exception as e:
                get_logger().warning(f"Could not clean up {item}: {e}")
        get_logger().info(f"Download directory cleanup completed for track {track_id}")
    except Exception as e:
        get_logger().error(f"Download directory cleanup failed: {e}")
        raise


def non_empty_audio_file(path: str) -> bool:
    return path.endswith(AUDIO_EXTENSIONS) and os.path.isfile(path) and os.path.getsize(path) > 0


def find_audio_files(search_path: str, found: list[str], max_depth: int = 3, current_depth: int = 0) -> None:
    if current_depth > max_depth:
        return
    try:
        for item in os.listdir(search_path):
            item_path = os.path.join(search_path, item)
            if os.path.isfile(item_path):
                if non_empty_audio_file(item_path):
                    found.append(item_path)
            elif os.path.isdir(item_path) and current_depth < max_depth:
                find_audio_files(item_path, found, max_depth, current_depth + 1)
    except Exception as e:
        get_logger().warning(f"Error searching {search_path}: {e}")


def audio_files_since(output_dir: str, before_files: set) -> list[str]:
    """Audio files new in output_dir since before_files, or every one when none are new."""
    after_files: set = set()
    try:
        after_files = set(os.listdir(output_dir))
    except Exception:
        pass

    new_items = after_files - before_files
    downloaded_files: list[str] = []
    if not new_items:
        get_logger().info("No new items detected, searching entire directory for audio files")
        find_audio_files(output_dir, downloaded_files)
    for item in new_items:
        item_path = os.path.join(output_dir, item)
        if os.path.isdir(item_path):
            find_audio_files(item_path, downloaded_files)
        elif non_empty_audio_file(item_path):
            downloaded_files.append(item_path)

    if not downloaded_files:
        get_logger().error(f"No audio files found. New items: {new_items}")
    return downloaded_files


def file_size(path: str) -> int:
    try:
        return os.path.getsize(path)
    except OSError:
        return 0
