"""``python -m provider_ytdlp``: the yt-dlp (YouTube, SoundCloud) download provider."""

from groovenet_client.provider import run
from groovenet_client.provider.fetching import make_fetch
from groovenet_client.provider.observability import capture_exception, init_sentry
from groovenet_client.provider.usage import flush, maybe_flush

from .config import logger
from .download import download_with_ytdlp
from .manifest import health, manifest


def download(url, output_dir, track_id, _settings, log_sink, _fallback_info):
    return download_with_ytdlp(url, output_dir, track_id, log_sink=log_sink)


def main() -> None:
    init_sentry("provider-ytdlp")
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
