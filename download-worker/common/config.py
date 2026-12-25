"""Logging every download-worker process shares: the media worker and the providers."""

import logging

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("download-worker")
