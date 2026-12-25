"""Tests for the yt-dlp downloader: the strategy ladder, stderr parsing and usage counts."""

import os
import subprocess
from unittest.mock import patch

import pytest
from providers.ytdlp.download import _extract_ytdlp_error, download_with_ytdlp


def make_proc(returncode=0, stdout="", stderr=""):
    return subprocess.CompletedProcess(args=[], returncode=returncode, stdout=stdout, stderr=stderr)


def write_audio(path, size=1024):
    """Create a non-empty file; discovery skips zero-byte files."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(b"\0" * size)
    return path


# ---------------------------------------------------------------------------
# download_with_ytdlp
# ---------------------------------------------------------------------------


class TestDownloadWithYtdlp:
    @patch("providers.ytdlp.download.run_subprocess")
    def test_returns_on_the_first_successful_strategy(self, mock_run, tmp_path):
        write_audio(str(tmp_path / "t1.m4a"))
        mock_run.return_value = make_proc(returncode=0)

        result = download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

        assert result.endswith("t1.m4a")
        assert mock_run.call_count == 1

    @patch("providers.ytdlp.download.run_subprocess")
    def test_uses_the_android_client_first(self, mock_run, tmp_path):
        write_audio(str(tmp_path / "t1.m4a"))
        mock_run.return_value = make_proc(returncode=0)

        download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

        assert "youtube:player_client=android" in mock_run.call_args[0][0]

    @patch("providers.ytdlp.download.run_subprocess")
    def test_advances_to_the_next_strategy_on_failure(self, mock_run, tmp_path):
        calls = []

        def run(args, **kw):
            calls.append(args)
            if len(calls) < 3:
                return make_proc(returncode=1, stderr="ERROR: blocked")
            write_audio(str(tmp_path / "t1.m4a"))
            return make_proc(returncode=0)

        mock_run.side_effect = run

        result = download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

        assert result.endswith("t1.m4a")
        assert len(calls) == 3

    @patch("providers.ytdlp.download.run_subprocess")
    def test_reports_the_last_error_when_every_strategy_fails(self, mock_run, tmp_path):
        mock_run.return_value = make_proc(returncode=1, stderr="ERROR: video unavailable")

        with pytest.raises(Exception, match="video unavailable"):
            download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

        assert mock_run.call_count == 4

    @patch("providers.ytdlp.download.run_subprocess")
    def test_a_timeout_does_not_abort_the_ladder(self, mock_run, tmp_path):
        mock_run.side_effect = subprocess.TimeoutExpired(cmd="yt-dlp", timeout=300)

        with pytest.raises(Exception, match="Download timeout"):
            download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

        assert mock_run.call_count == 4

    @patch("providers.ytdlp.download.run_subprocess")
    def test_an_unexpected_error_does_not_abort_the_ladder(self, mock_run, tmp_path):
        mock_run.side_effect = RuntimeError("boom")

        with pytest.raises(Exception, match="boom"):
            download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

        assert mock_run.call_count == 4

    @patch("providers.ytdlp.download.run_subprocess")
    def test_keeps_trying_when_a_strategy_exits_0_without_a_file(self, mock_run, tmp_path):
        mock_run.return_value = make_proc(returncode=0)

        with pytest.raises(Exception, match="All download strategies failed"):
            download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

        assert mock_run.call_count == 4

    @patch("providers.ytdlp.download.run_subprocess")
    def test_ignores_files_belonging_to_another_track(self, mock_run, tmp_path):
        write_audio(str(tmp_path / "other.m4a"))
        mock_run.return_value = make_proc(returncode=0)

        with pytest.raises(Exception, match="All download strategies failed"):
            download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

    @patch("providers.ytdlp.download.run_subprocess")
    def test_accepts_an_mp3_result(self, mock_run, tmp_path):
        write_audio(str(tmp_path / "t1.mp3"))
        mock_run.return_value = make_proc(returncode=0)

        assert download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1").endswith(".mp3")

    @patch("providers.ytdlp.download.run_subprocess")
    def test_wraps_the_failure_as_a_ytdlp_error(self, mock_run, tmp_path):
        mock_run.return_value = make_proc(returncode=1, stderr="ERROR: nope")

        with pytest.raises(Exception, match="yt-dlp error:"):
            download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")


# ---------------------------------------------------------------------------
# _extract_ytdlp_error
# ---------------------------------------------------------------------------


class TestExtractYtdlpError:
    def test_returns_the_first_error_line_without_its_prefix(self):
        stderr = "[info] downloading\nERROR: Video unavailable\nERROR: second"

        assert _extract_ytdlp_error(stderr) == "Video unavailable"

    def test_ignores_leading_whitespace(self):
        assert _extract_ytdlp_error("   ERROR:  spaced  ") == "spaced"

    def test_falls_back_to_the_whole_stderr_when_no_error_line(self):
        assert _extract_ytdlp_error("just some warning text") == "just some warning text"

    @pytest.mark.parametrize("value", ["", None])
    def test_handles_empty_input(self, value):
        assert _extract_ytdlp_error(value) == ""


class TestYtdlpUsage:
    """Each yt-dlp invocation is one usage record (#1520)."""

    @staticmethod
    def records(fresh_usage):
        return {(b["provider"], b["outcome"]): b["count"] for b in fresh_usage._drain()}

    @patch("providers.ytdlp.download.run_subprocess")
    def test_counts_every_attempt_by_outcome(self, mock_run, tmp_path, fresh_usage, capsys):
        calls = []

        def run(args, **kw):
            calls.append(args)
            if len(calls) == 1:
                return make_proc(returncode=1, stderr="ERROR: HTTP Error 429: Too Many Requests")
            if len(calls) == 2:
                raise subprocess.TimeoutExpired(cmd="yt-dlp", timeout=300)
            if len(calls) == 3:
                return make_proc(returncode=0)  # exits 0 but wrote nothing
            write_audio(str(tmp_path / "t1.m4a"), size=777)
            return make_proc(returncode=0)

        mock_run.side_effect = run

        download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

        assert self.records(fresh_usage) == {
            ("youtube", "rate_limited"): 1,
            ("youtube", "timeout"): 1,
            ("youtube", "error"): 1,
            ("youtube", "ok"): 1,
        }
        assert '"bytes": 777' in capsys.readouterr().out

    @patch("providers.ytdlp.download.run_subprocess")
    def test_soundcloud_is_its_own_provider(self, mock_run, tmp_path, fresh_usage):
        write_audio(str(tmp_path / "t1.mp3"))
        mock_run.return_value = make_proc(returncode=0)

        download_with_ytdlp("https://soundcloud.com/a/b", str(tmp_path), "t1")

        assert self.records(fresh_usage) == {("soundcloud", "ok"): 1}

    @patch("providers.ytdlp.download.run_subprocess")
    def test_an_unexpected_failure_to_run_is_counted_as_an_error(self, mock_run, tmp_path, fresh_usage):
        mock_run.side_effect = FileNotFoundError("yt-dlp")

        with pytest.raises(Exception, match="All download strategies failed"):
            download_with_ytdlp("https://youtu.be/x", str(tmp_path), "t1")

        assert self.records(fresh_usage) == {("youtube", "error"): 4}
