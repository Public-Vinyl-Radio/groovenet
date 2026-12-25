"""``python -m providers.ytdlp``: the yt-dlp (YouTube, SoundCloud) download provider."""

from common.config import logger
from common.observability import capture_exception, init_sentry
from common.usage import flush, maybe_flush
from groovenet_client.provider import run

from ..fetching import make_fetch
from .download import download_with_ytdlp
from .manifest import health, manifest


def download(url, output_dir, track_id, _settings, log_sink, _fallback_info):
    return download_with_ytdlp(url, output_dir, track_id, log_sink=log_sink)


def main() -> None:
    init_sentry()
    logger.info("Starting the yt-dlp provider...")
    run(
        manifest(),
        make_fetch(download),
        health,
        client_name="worker",
        tick=maybe_flush,
        on_stop=flush,
        on_error=capture_exception,
    )


if __name__ == "__main__":
    main()
