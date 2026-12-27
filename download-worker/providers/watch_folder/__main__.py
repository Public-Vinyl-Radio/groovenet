"""``python -m providers.watch_folder``: import files you already have (#1679, epic #1665)."""

import os

from common.config import logger
from groovenet_client.client import GroovenetClient
from groovenet_client.provider import DEFAULT_INCOMING_DIR, FetchFailed, JobContext, run
from groovenet_client.provider.observability import capture_exception, init_sentry
from groovenet_client.providers import FetchResult, ProviderJob

from .manifest import health, manifest
from .scanner import Scanner

DEFAULT_IMPORT_DIR = "/app/import"
DEFAULT_SCAN_SECONDS = 300


def fetch(_job: ProviderJob, _ctx: JobContext) -> FetchResult:
    """An import provider is given no jobs; it offers files instead."""
    raise FetchFailed("invalid_job", "The watch folder imports files; it does not fetch")


def scan_seconds() -> float:
    try:
        return max(10.0, float(os.getenv("IMPORT_SCAN_SECONDS", DEFAULT_SCAN_SECONDS)))
    except ValueError:
        return DEFAULT_SCAN_SECONDS


def main() -> None:
    init_sentry("download-worker")
    logger.info("Starting the watch-folder provider...")
    scanner = Scanner(
        root=os.getenv("IMPORT_DIR", DEFAULT_IMPORT_DIR),
        incoming=os.getenv("PROVIDER_INCOMING_DIR", DEFAULT_INCOMING_DIR),
        client=GroovenetClient(os.getenv("APP_URL", "http://app:3000"), client_name="worker"),
        scan_seconds=scan_seconds(),
    )
    run(manifest(), fetch, health, client_name="worker", tick=scanner.tick, on_error=capture_exception)


if __name__ == "__main__":
    main()
