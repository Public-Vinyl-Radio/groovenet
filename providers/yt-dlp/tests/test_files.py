"""Publishing helpers: cleaning the scratch directory, file modes, sizes."""

import os
import stat

import pytest
from provider_ytdlp.files import cleanup_download_directory, file_size, make_library_readable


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

        monkeypatch.setattr("provider_ytdlp.files.os.unlink", flaky)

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
