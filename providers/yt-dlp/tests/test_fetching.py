"""What the provider does around yt-dlp: scratch file -> incoming directory -> result (#1678, #1681)."""

import os
import stat
from unittest.mock import MagicMock

import pytest
from groovenet_client.provider import FetchFailed, JobContext
from groovenet_client.provider.testing import check_fetch
from provider_ytdlp import fetching
from provider_ytdlp.fetching import classify_error, make_fetch, safe_name


def make_job(provider="yt-dlp", **over):
    job = {
        "contract": 1,
        "job_id": "job-1",
        "provider": provider,
        "op": "fetch",
        "scope": "track",
        "attempt": 1,
        "lease_seconds": 90,
        "target": {
            "friend_id": 7,
            "release_id": "r1",
            "tracks": [
                {
                    "track_id": "t/1",
                    "position": None,
                    "title": "S",
                    "artist": "A",
                    "duration_seconds": None,
                    "isrc": None,
                    "links": {},
                }
            ],
        },
        "source": {"url": "https://youtu.be/x", "link_kind": "youtube"},
        "options": {},
        "output": {"dir": "job-1-1"},
    }
    job.update(over)
    return job


@pytest.fixture
def dirs(tmp_path, monkeypatch):
    downloads = tmp_path / "downloads"
    out = tmp_path / "incoming" / "job-1-1"
    out.mkdir(parents=True)
    monkeypatch.setattr(fetching, "DOWNLOAD_DIR", str(downloads))
    return downloads, out


def writes(content=b"audio", ext=".m4a", mode=None):
    def download(url, output_dir, track_id, log):
        path = os.path.join(output_dir, f"{track_id.replace('/', '_')}{ext}")
        with open(path, "wb") as f:
            f.write(content)
        if mode is not None:
            os.chmod(path, mode)
        return path

    return download


def run(fetch, job, out):
    return fetch(job, JobContext(job=job, output_dir=str(out)))


class TestClassifyError:
    @pytest.mark.parametrize(
        ("message", "code", "retryable"),
        [
            ("Rate limited - please try again later", "rate_limited", True),
            ("HTTP Error 429: Too Many Requests", "rate_limited", True),
            ("The read operation timed out", "timeout", True),
            ("Authentication failed - cookie file may be expired or invalid", "auth_required", False),
            ("Sign in to confirm you are not a bot", "auth_required", False),
            ("Track not available in your region", "region_unavailable", False),
            ("Track not found", "not_found", False),
            ("Video unavailable", "not_found", False),
            ("yt-dlp error: boom", "internal", False),
        ],
    )
    def test_maps_a_message(self, message, code, retryable):
        assert classify_error(message) == (code, retryable)


class TestMakeFetch:
    def test_the_file_lands_in_the_output_directory_and_is_described(self, dirs):
        downloads, out = dirs
        seen = {}

        def download(url, output_dir, track_id, log):
            seen.update(url=url, track_id=track_id, output_dir=output_dir)
            return writes()(url, output_dir, track_id, log)

        job = make_job()
        ctx = JobContext(job=job, output_dir=str(out))
        result = make_fetch(download)(job, ctx)

        assert seen == {"url": "https://youtu.be/x", "track_id": "t/1", "output_dir": str(downloads)}
        assert result == {
            "status": "completed",
            "files": [{"path": "t_1.m4a", "track_id": "t/1", "format": "m4a", "bytes": 5}],
            "source": {"url": "https://youtu.be/x"},
        }
        assert (out / "t_1.m4a").read_bytes() == b"audio"
        assert ctx.logs == ["Attempting yt-dlp for youtube: https://youtu.be/x"]
        assert not list(downloads.iterdir())  # the scratch directory is emptied

    def test_the_published_file_is_0644_despite_a_0600_source_and_umask(self, dirs):
        _, out = dirs
        old = os.umask(0o077)
        try:
            run(make_fetch(writes(mode=0o600)), make_job(), out)
        finally:
            os.umask(old)
        assert stat.S_IMODE((out / "t_1.m4a").stat().st_mode) == 0o644

    def test_a_cleanup_failure_does_not_fail_the_download(self, dirs, monkeypatch):
        _, out = dirs
        monkeypatch.setattr(fetching, "cleanup_download_directory", MagicMock(side_effect=OSError("busy")))
        assert run(make_fetch(writes()), make_job(), out)["status"] == "completed"

    def test_downloader_errors_become_coded_failures(self, dirs):
        _, out = dirs

        def boom(*args):
            raise RuntimeError("Rate limited - please try again later")

        with pytest.raises(FetchFailed) as caught:
            run(make_fetch(boom), make_job(), out)
        assert (caught.value.code, caught.value.retryable) == ("rate_limited", True)

    def test_a_failure_the_downloader_already_coded_is_kept(self, dirs):
        _, out = dirs

        def coded(*args):
            raise FetchFailed("not_found", "gone")

        with pytest.raises(FetchFailed) as caught:
            run(make_fetch(coded), make_job(), out)
        assert caught.value.code == "not_found"

    def test_no_file_is_an_internal_failure(self, dirs):
        _, out = dirs
        with pytest.raises(FetchFailed, match="no file") as caught:
            run(make_fetch(lambda *a: None), make_job(), out)
        assert caught.value.code == "internal"

    def test_refuses_jobs_with_no_source_or_no_tracks(self, dirs):
        _, out = dirs
        fetch = make_fetch(writes())
        with pytest.raises(FetchFailed) as caught:
            run(fetch, make_job(source=None), out)
        assert caught.value.code == "invalid_job"
        no_tracks = make_job()
        no_tracks["target"]["tracks"] = []
        with pytest.raises(FetchFailed):
            run(fetch, no_tracks, out)

    def test_a_track_id_never_escapes_the_output_directory(self, dirs):
        _, out = dirs
        job = make_job()
        job["target"]["tracks"][0]["track_id"] = "../../etc/passwd"
        result = run(make_fetch(writes()), job, out)
        name = result["files"][0]["path"]
        assert "/" not in name and not name.startswith(".")
        assert (out / name).exists()
        assert safe_name("...") == "_"
        assert safe_name("") == "_"

    def test_it_passes_the_contract_rules_through_the_kit(self, dirs, tmp_path):
        app = check_fetch(make_fetch(writes()), make_job(), str(tmp_path / "kit"))
        assert app.results[0][1]["status"] == "completed"
        assert (tmp_path / "kit" / "job-1-1" / "t_1.m4a").exists()
