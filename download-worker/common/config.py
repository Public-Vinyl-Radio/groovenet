"""Logging every download-worker process shares: the media worker and the providers.

The provider kit's helpers log under the name configured here, so their lines keep the
``download-worker`` logger name.
"""

from groovenet_client.provider.log import configure_logging

logger = configure_logging("download-worker")
