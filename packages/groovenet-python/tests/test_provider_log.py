import logging

from groovenet_client.provider import files, log


def test_the_kit_logs_under_the_name_the_provider_configured(caplog, tmp_path):
    previous = log._name
    try:
        logger = log.configure_logging("provider-demo")
        assert logger.name == "provider-demo" and log.get_logger() is logger

        with caplog.at_level(logging.WARNING, logger="provider-demo"):
            files.make_library_readable(str(tmp_path / "missing.m4a"))

        assert [r.name for r in caplog.records] == ["provider-demo"]
    finally:
        log._name = previous


def test_the_default_logger_name_is_generic():
    assert log.DEFAULT_LOGGER_NAME == "groovenet-provider"
