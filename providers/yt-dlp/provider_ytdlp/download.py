import os
import subprocess
import time

from groovenet_client.provider.files import file_size
from groovenet_client.provider.subprocess_utils import run_subprocess
from groovenet_client.provider.usage import error_outcome, record_call, stderr_outcome

from .config import logger


def _ytdlp_provider(url: str) -> str:
    """The usage label for a yt-dlp source: SoundCloud by host, otherwise YouTube."""
    return "soundcloud" if "soundcloud.com" in url.lower() else "youtube"


def download_with_ytdlp(
    url: str,
    output_dir: str,
    track_id: str,
    log_sink: list[str] | None = None,
) -> str | None:
    provider = _ytdlp_provider(url)
    try:
        output_template = f"{output_dir}/{track_id}.%(ext)s"

        strategies = [
            {
                "args": [
                    "yt-dlp",
                    "--extractor-args",
                    "youtube:player_client=android",
                    "-f",
                    "bestaudio[ext=m4a]/bestaudio/best",
                    "-x",
                    "--audio-format",
                    "m4a",
                    "--no-playlist",
                    "--output",
                    output_template,
                    url,
                ],
                "name": "Android client",
            },
            {
                "args": [
                    "yt-dlp",
                    "--extractor-args",
                    "youtube:player_client=ios",
                    "-f",
                    "bestaudio/best",
                    "-x",
                    "--audio-format",
                    "m4a",
                    "--no-playlist",
                    "--output",
                    output_template,
                    url,
                ],
                "name": "iOS client",
            },
            {
                "args": [
                    "yt-dlp",
                    "--extractor-args",
                    "youtube:player_client=web",
                    "-f",
                    "ba/b",
                    "-x",
                    "--audio-format",
                    "m4a",
                    "--output",
                    output_template,
                    url,
                ],
                "name": "Web client",
            },
            {
                "args": [
                    "yt-dlp",
                    "-f",
                    "bestaudio/best",
                    "-x",
                    "--audio-format",
                    "m4a",
                    "--output",
                    output_template,
                    url,
                ],
                "name": "Default extraction",
            },
        ]

        last_error = None
        for i, strategy in enumerate(strategies, 1):
            logger.info(f"Trying strategy {i}/{len(strategies)}: {strategy['name']}")
            try:
                started = time.monotonic()
                try:
                    result = run_subprocess(strategy["args"], timeout=300, log_sink=log_sink)
                except Exception as e:
                    record_call(provider, "download", error_outcome(e), (time.monotonic() - started) * 1000)
                    raise
                ms = (time.monotonic() - started) * 1000
                if result.returncode == 0:
                    for file in os.listdir(output_dir):
                        if file.startswith(track_id) and (file.endswith(".m4a") or file.endswith(".mp3")):
                            logger.info(f"Downloaded with strategy: {strategy['name']}")
                            path = os.path.join(output_dir, file)
                            record_call(provider, "download", "ok", ms, bytes_written=file_size(path))
                            return path
                    # Exit 0 without a file is a failed attempt, the same as for the ladder.
                    record_call(provider, "download", "error", ms)
                    logger.warning(f"Strategy {strategy['name']} completed but file not found")
                else:
                    record_call(provider, "download", stderr_outcome(result.returncode, result.stderr), ms)
                    last_error = _extract_ytdlp_error(result.stderr)
            except subprocess.TimeoutExpired:
                logger.warning(f"Strategy {strategy['name']} timed out")
                last_error = "Download timeout"
            except Exception as e:
                logger.warning(f"Strategy {strategy['name']} error: {e}")
                last_error = str(e)

        raise Exception(f"All download strategies failed. Last error: {last_error}")

    except Exception as e:
        raise Exception(f"yt-dlp error: {str(e)}")


def _extract_ytdlp_error(stderr: str) -> str:
    """Return the first ERROR: line from yt-dlp stderr, or the full stderr if none found."""
    for line in (stderr or "").splitlines():
        stripped = line.strip()
        if stripped.startswith("ERROR:"):
            return stripped[len("ERROR:") :].strip()
    return (stderr or "").strip()
