"""Logging for the yt-dlp provider.

The provider kit's helpers log under the name configured here.
"""

from groovenet_client.provider.log import configure_logging

logger = configure_logging("provider-ytdlp")
