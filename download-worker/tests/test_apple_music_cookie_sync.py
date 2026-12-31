"""The Apple Music provider fetches its cookie file from the app (#1724)."""

import os
import stat

import pytest
from groovenet_client.client import GroovenetApiError
from providers.apple_music import cookies


class FakeResponse:
    def __init__(self, body: bytes):
        self.body = body

    def iter_content(self, chunk_size):
        yield self.body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return None


class FakeClient:
    def __init__(self, outcome):
        self.outcome = outcome
        self.calls = []

    def fetch_provider_file(self, provider_id, key):
        self.calls.append((provider_id, key))
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return self.outcome


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setenv("PROVIDER_INCOMING_DIR", str(tmp_path))
    monkeypatch.delenv("GAMDL_COOKIE_FILE", raising=False)
    monkeypatch.setattr(cookies, "_last_sync", float("-inf"))
    monkeypatch.setattr(cookies, "_client", None)


def use(monkeypatch, outcome):
    client = FakeClient(outcome)
    monkeypatch.setattr(cookies, "_client", client)
    return client


def test_the_synced_file_lives_in_the_providers_own_hidden_state_directory(tmp_path):
    assert cookies.synced_cookie_path() == str(tmp_path / ".state" / "cookies.txt")


def test_fetches_the_file_over_the_providers_token_and_keeps_it_private(monkeypatch, tmp_path):
    client = use(monkeypatch, FakeResponse(b"# Netscape\n.apple.com\tTRUE\n"))
    cookies.sync_cookies(now=1000.0)
    assert client.calls == [("apple-music", "cookies")]
    path = tmp_path / ".state" / "cookies.txt"
    assert path.read_bytes().startswith(b"# Netscape")
    assert stat.S_IMODE(path.stat().st_mode) == 0o600


def test_fetches_at_most_once_a_minute(monkeypatch):
    client = use(monkeypatch, FakeResponse(b"apple"))
    cookies.sync_cookies(now=1000.0)
    cookies.sync_cookies(now=1030.0)
    assert len(client.calls) == 1
    cookies.sync_cookies(now=1061.0)
    assert len(client.calls) == 2


def test_stops_using_the_copy_when_the_owner_removes_the_upload(monkeypatch, tmp_path):
    path = tmp_path / ".state" / "cookies.txt"
    path.parent.mkdir()
    path.write_text("apple")
    use(monkeypatch, GroovenetApiError(404, "No file uploaded"))
    cookies.sync_cookies(now=1000.0)
    assert not path.exists()


def test_keeps_the_old_copy_when_the_app_cannot_be_reached(monkeypatch, tmp_path):
    path = tmp_path / ".state" / "cookies.txt"
    path.parent.mkdir()
    path.write_text("apple")
    use(monkeypatch, GroovenetApiError(503, "unavailable"))
    cookies.sync_cookies(now=1000.0)
    assert path.read_text() == "apple"
    use(monkeypatch, OSError("disk full"))
    cookies.sync_cookies(now=2000.0)
    assert path.read_text() == "apple"


def test_builds_its_client_from_the_app_url(monkeypatch):
    built = []

    class Built(FakeClient):
        def __init__(self, url, client_name):
            super().__init__(GroovenetApiError(404, "none"))
            built.append((url, client_name))

    monkeypatch.setattr(cookies, "GroovenetClient", Built)
    monkeypatch.setenv("APP_URL", "http://app.test:3000")
    cookies.sync_cookies(now=1000.0)
    assert built == [("http://app.test:3000", "worker")]


class TestCookieCheckState:
    def put(self, tmp_path, content):
        path = tmp_path / ".state" / "cookies.txt"
        path.parent.mkdir(exist_ok=True)
        path.write_text(content)
        return path

    def test_missing_without_any_file(self):
        assert cookies.cookie_check_state() == "missing"

    def test_ok_with_apple_cookies(self, tmp_path):
        self.put(tmp_path, ".music.apple.com\tTRUE")
        assert cookies.cookie_check_state() == "ok"

    def test_says_why_a_file_will_not_be_used(self, tmp_path):
        path = self.put(tmp_path, "   ")
        assert cookies.cookie_check_state() == "empty"
        path.write_text(".example.com\tTRUE")
        assert cookies.cookie_check_state() == "no_apple_cookies"

    def test_unreadable_when_the_file_cannot_be_read(self, tmp_path):
        path = self.put(tmp_path, "apple")
        path.chmod(0)
        try:
            if os.access(path, os.R_OK):  # running as root
                pytest.skip("root reads everything")
            assert cookies.cookie_check_state() == "unreadable"
        finally:
            path.chmod(0o600)

    def test_a_legacy_shared_file_still_counts_until_the_app_stops_writing_it(self, monkeypatch, tmp_path):
        legacy = tmp_path / "legacy.txt"
        legacy.write_text("apple")
        monkeypatch.setenv("GAMDL_COOKIE_FILE", str(legacy))
        assert cookies.cookie_check_state() == "ok"
