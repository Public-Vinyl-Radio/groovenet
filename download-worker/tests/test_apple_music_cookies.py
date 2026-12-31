"""Tests for the Apple Music downloader's internals: cookie resolution. The gamdl API port is in
test_apple_music_download.py."""

import os

from providers.apple_music.download import resolve_gamdl_cookie_file

# ---------------------------------------------------------------------------
# resolve_gamdl_cookie_file
# ---------------------------------------------------------------------------


class TestResolveGamdlCookieFile:
    def test_prefers_the_file_fetched_from_the_app(self, tmp_path, monkeypatch):
        monkeypatch.setenv("PROVIDER_INCOMING_DIR", str(tmp_path))
        synced = tmp_path / ".state" / "cookies.txt"
        synced.parent.mkdir()
        synced.write_text("apple")
        legacy = tmp_path / "legacy.txt"
        legacy.write_text("apple")
        monkeypatch.setenv("GAMDL_COOKIE_FILE", str(legacy))

        assert resolve_gamdl_cookie_file() == str(synced)

    def test_prefers_an_existing_configured_path(self, tmp_path, monkeypatch):
        configured = tmp_path / "cookies.txt"
        configured.write_text("apple")
        monkeypatch.setenv("GAMDL_COOKIE_FILE", str(configured))

        assert resolve_gamdl_cookie_file() == str(configured)

    def test_falls_back_to_a_legacy_path_when_it_exists(self, tmp_path, monkeypatch):
        monkeypatch.delenv("GAMDL_COOKIE_FILE", raising=False)
        legacy = "/app/cookies/gamdl_cookies.txt"
        monkeypatch.setattr(os.path, "exists", lambda p: p == legacy)

        assert resolve_gamdl_cookie_file() == legacy

    def test_prefers_the_second_legacy_path_when_the_first_is_absent(self, monkeypatch):
        monkeypatch.delenv("GAMDL_COOKIE_FILE", raising=False)
        second = "/app/cookies/music.apple.com_cookies.txt"
        monkeypatch.setattr(os.path, "exists", lambda p: p == second)

        assert resolve_gamdl_cookie_file() == second

    def test_returns_the_configured_path_even_when_nothing_exists(self, monkeypatch):
        """Callers warn about a missing file, so the configured path is still returned."""
        monkeypatch.setenv("GAMDL_COOKIE_FILE", "/nope/cookies.txt")
        monkeypatch.setattr(os.path, "exists", lambda p: False)

        assert resolve_gamdl_cookie_file() == "/nope/cookies.txt"

    def test_returns_none_when_unset_and_no_fallback_exists(self, monkeypatch):
        monkeypatch.delenv("GAMDL_COOKIE_FILE", raising=False)
        monkeypatch.setattr(os.path, "exists", lambda p: False)

        assert resolve_gamdl_cookie_file() is None

    def test_does_not_probe_a_duplicated_candidate_twice(self, monkeypatch):
        """A configured path equal to a legacy path must not be checked twice."""
        legacy = "/app/cookies/gamdl_cookies.txt"
        monkeypatch.setenv("GAMDL_COOKIE_FILE", legacy)
        probed = []

        def exists(p):
            probed.append(p)
            return False

        monkeypatch.setattr(os.path, "exists", exists)

        resolve_gamdl_cookie_file()

        assert probed.count(legacy) == 1
