"""Publishing helpers every provider shares: cleaning the scratch directory, file modes, discovery."""

import os
import stat

import pytest
from groovenet_client.client import GroovenetApiError
from groovenet_client.provider.files import (
    audio_files_since,
    cleanup_download_directory,
    download_secret_file,
    file_size,
    find_audio_files,
    make_library_readable,
    non_empty_audio_file,
)


class TestCleanupDownloadDirectory:
    def test_removes_files_and_directories(self, tmp_path):
        (tmp_path / "a.m4a").write_text("x")
        nested = tmp_path / "Album"
        nested.mkdir()
        (nested / "b.m4a").write_text("y")

        cleanup_download_directory(str(tmp_path), "t1")

        assert list(tmp_path.iterdir()) == []

    def test_is_a_noop_on_an_empty_directory(self, tmp_path):
        cleanup_download_directory(str(tmp_path), "t1")

        assert list(tmp_path.iterdir()) == []

    def test_keeps_going_when_one_entry_cannot_be_removed(self, tmp_path, monkeypatch):
        (tmp_path / "a.m4a").write_text("x")
        (tmp_path / "b.m4a").write_text("y")
        failed = []

        real_unlink = os.unlink

        def flaky(path):
            if path.endswith("a.m4a"):
                failed.append(path)
                raise PermissionError("locked")
            real_unlink(path)

        monkeypatch.setattr("groovenet_client.provider.files.os.unlink", flaky)

        cleanup_download_directory(str(tmp_path), "t1")

        # The failure is logged and skipped; the other file is still removed.
        assert failed
        assert [p.name for p in tmp_path.iterdir()] == ["a.m4a"]

    def test_raises_when_the_directory_cannot_be_listed(self, tmp_path):
        with pytest.raises(Exception):
            cleanup_download_directory(str(tmp_path / "does-not-exist"), "t1")


def test_make_library_readable_sets_0644_from_0600(tmp_path):
    f = tmp_path / "a.m4a"
    f.write_bytes(b"x")
    f.chmod(0o600)
    old = os.umask(0o077)
    try:
        make_library_readable(str(f))
    finally:
        os.umask(old)
    assert stat.S_IMODE(f.stat().st_mode) == 0o644


def test_make_library_readable_logs_missing_file(tmp_path, caplog):
    make_library_readable(str(tmp_path / "missing.m4a"))
    assert "Could not make" in caplog.text


def test_file_size_is_zero_for_a_missing_file(tmp_path):
    (tmp_path / "a.m4a").write_bytes(b"abc")
    assert file_size(str(tmp_path / "a.m4a")) == 3
    assert file_size(str(tmp_path / "missing")) == 0


def test_non_empty_audio_file_wants_an_audio_extension_and_content(tmp_path):
    (tmp_path / "a.m4a").write_bytes(b"x")
    (tmp_path / "empty.m4a").write_bytes(b"")
    (tmp_path / "a.txt").write_bytes(b"x")
    assert non_empty_audio_file(str(tmp_path / "a.m4a"))
    assert not non_empty_audio_file(str(tmp_path / "empty.m4a"))
    assert not non_empty_audio_file(str(tmp_path / "a.txt"))


def test_audio_files_since_reports_new_files_and_falls_back_to_all(tmp_path):
    (tmp_path / "old.m4a").write_bytes(b"x")
    before = set(os.listdir(tmp_path))
    (tmp_path / "Album").mkdir()
    (tmp_path / "Album" / "new.m4a").write_bytes(b"x")
    (tmp_path / "loose.flac").write_bytes(b"x")
    found = sorted(os.path.basename(p) for p in audio_files_since(str(tmp_path), before))
    assert found == ["loose.flac", "new.m4a"]
    # Nothing new: every audio file in the tree.
    everything = sorted(os.path.basename(p) for p in audio_files_since(str(tmp_path), set(os.listdir(tmp_path))))
    assert everything == ["loose.flac", "new.m4a", "old.m4a"]
    assert audio_files_since(str(tmp_path / "missing"), set()) == []


def test_find_audio_files_stops_at_max_depth(tmp_path):
    deep = tmp_path / "a" / "b" / "c" / "d"
    deep.mkdir(parents=True)
    (deep / "deep.m4a").write_bytes(b"x")
    found: list[str] = []
    find_audio_files(str(tmp_path), found)
    assert found == []


def test_audio_files_since_finds_new_files_and_nested_ones(tmp_path):
    (tmp_path / "old.m4a").write_bytes(b"x")
    before = set(os.listdir(tmp_path))
    (tmp_path / "new.flac").write_bytes(b"x")
    (tmp_path / "empty.mp3").write_bytes(b"")
    album = tmp_path / "album"
    album.mkdir()
    (album / "t1.m4a").write_bytes(b"x")

    found = audio_files_since(str(tmp_path), before)

    assert sorted(os.path.basename(p) for p in found) == ["new.flac", "t1.m4a"]


def test_audio_files_since_searches_everything_when_nothing_is_new(tmp_path):
    (tmp_path / "a.mp3").write_bytes(b"x")

    found = audio_files_since(str(tmp_path), set(os.listdir(tmp_path)))

    assert [os.path.basename(p) for p in found] == ["a.mp3"]


def test_audio_files_since_logs_when_there_is_no_audio(tmp_path, caplog):
    assert audio_files_since(str(tmp_path / "missing"), set()) == []
    assert "No audio files found" in caplog.text


def test_find_audio_files_stops_at_its_depth_and_survives_a_missing_directory(tmp_path):
    found: list[str] = []
    find_audio_files(str(tmp_path), found, max_depth=0, current_depth=1)
    find_audio_files(str(tmp_path / "missing"), found)
    assert found == []


def test_find_audio_files_does_not_descend_past_max_depth(tmp_path):
    deep = tmp_path / "a"
    deep.mkdir()
    (deep / "t.mp3").write_bytes(b"x")
    found: list[str] = []

    find_audio_files(str(tmp_path), found, max_depth=0)

    assert found == []


def test_file_size_of_a_path_that_is_not_there_is_zero(tmp_path):
    assert file_size(str(tmp_path / "nope")) == 0


class _Response:
    def __init__(self, chunks, fail_after=None):
        self.chunks = chunks
        self.fail_after = fail_after
        self.closed = False

    def iter_content(self, chunk_size):
        for index, chunk in enumerate(self.chunks):
            if self.fail_after is not None and index >= self.fail_after:
                raise OSError("connection reset")
            yield chunk

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.closed = True


class _Client:
    def __init__(self, outcome):
        self.outcome = outcome
        self.calls = []

    def fetch_provider_file(self, provider_id, key):
        self.calls.append((provider_id, key))
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return self.outcome


class TestDownloadSecretFile:
    def test_writes_the_file_privately_and_replaces_the_old_one(self, tmp_path):
        destination = tmp_path / "state" / "cookies.txt"
        destination.parent.mkdir()
        destination.write_text("old")
        response = _Response([b"# Netscape\n", b"cookie"])
        client = _Client(response)

        assert download_secret_file(client, "any-provider", "cookies", str(destination)) is True

        assert client.calls == [("any-provider", "cookies")]
        assert destination.read_bytes() == b"# Netscape\ncookie"
        assert stat.S_IMODE(destination.stat().st_mode) == 0o600
        assert response.closed
        assert [p.name for p in destination.parent.iterdir()] == ["cookies.txt"]

    def test_creates_the_directory(self, tmp_path):
        destination = tmp_path / "new" / "dir" / "cookies.txt"
        assert download_secret_file(_Client(_Response([b"x"])), "p", "cookies", str(destination))
        assert destination.read_bytes() == b"x"

    def test_returns_false_until_a_file_is_uploaded(self, tmp_path):
        destination = tmp_path / "cookies.txt"
        client = _Client(GroovenetApiError(404, "No file uploaded"))
        assert download_secret_file(client, "p", "cookies", str(destination)) is False
        assert not destination.exists()

    def test_raises_any_other_failure(self, tmp_path):
        client = _Client(GroovenetApiError(403, "A provider token is required"))
        with pytest.raises(GroovenetApiError):
            download_secret_file(client, "p", "cookies", str(tmp_path / "cookies.txt"))

    def test_keeps_the_old_file_and_leaves_no_partial_one_when_the_download_breaks(self, tmp_path):
        destination = tmp_path / "cookies.txt"
        destination.write_text("old")
        client = _Client(_Response([b"new", b"more"], fail_after=1))
        with pytest.raises(OSError, match="connection reset"):
            download_secret_file(client, "p", "cookies", str(destination))
        assert destination.read_text() == "old"
        assert [p.name for p in tmp_path.iterdir()] == ["cookies.txt"]
