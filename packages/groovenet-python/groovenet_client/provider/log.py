"""Logging for a provider process.

A provider names its own logger once at start-up (``configure_logging("my-provider")``) and the
kit's helpers (``fetching``, ``files``, ``usage``, ``subprocess_utils``) log under that name, so
every line of a provider process carries the same logger name and format.
"""

import logging

LOG_FORMAT = "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
DEFAULT_LOGGER_NAME = "groovenet-provider"

_name = DEFAULT_LOGGER_NAME


def configure_logging(name: str, level: int = logging.INFO) -> logging.Logger:
    """Set up root logging (once per process) and make ``name`` the provider's logger."""
    global _name
    logging.basicConfig(level=level, format=LOG_FORMAT)
    _name = name
    return logging.getLogger(name)


def get_logger() -> logging.Logger:
    """The provider's logger: the one ``configure_logging`` named, else ``groovenet-provider``."""
    return logging.getLogger(_name)
