"""What every provider does around its downloader: scratch file -> incoming directory -> result (#1678)."""

import os
import stat
from unittest.mock import MagicMock

import pytest
from groovenet_client.provider import FetchFailed, JobContext
from groovenet_client.provider.testing import check_fetch
from providers import fetching
from providers.fetching import classify_error, make_fetch, safe_name


def make_job(provider="apple-music", **over):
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
        "source": {"url": "https://music.apple.com/x", "link_kind": "apple_music"},
        "options": {"quality": "lossless", "lossless_fallback": True},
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


def writes(content=b"audio", ext=".flac", mode=None):
    def download(url, output_dir, track_id, settings, log, fallback):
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
            ("Rate limited by Apple Music - please try again later", "rate_limited", True),
            ("HTTP Error 429: Too Many Requests", "rate_limited", True),
            ("The read operation timed out", "timeout", True),
            ("Apple Music subscription required", "subscription_required", False),
            ("Authentication failed - cookie file may be expired or invalid", "auth_required", False),
            ("Wrapper v2 session is signed out", "auth_required", False),
            ("Track not available in your region", "region_unavailable", False),
            ("Track not found on Apple Music", "not_found", False),
            ("Video unavailable", "not_found", False),
            ("gamdl failed: ValueError: boom", "internal", False),
        ],
    )
    def test_maps_a_message(self, message, code, retryable):
        assert classify_error(message) == (code, retryable)


class TestMakeFetch:
    def test_the_file_lands_in_the_output_directory_and_is_described(self, dirs):
        downloads, out = dirs
        seen = {}

        def download(url, output_dir, track_id, settings, log, fallback):
            seen.update(url=url, track_id=track_id, settings=settings)
            fallback.update({"fallback": "aac", "fallback_reason": "wrapper_signed_out"})
            return writes()(url, output_dir, track_id, settings, log, fallback)

        job = make_job()
        ctx = JobContext(job=job, output_dir=str(out))
        result = make_fetch(download, reports_fallback=True)(job, ctx)

        assert seen["url"] == "https://music.apple.com/x"
        assert seen["settings"] == {
            "quality": "lossless",
            "lossless_fallback": True,
            "track_id": "t/1",
            "friend_id": 7,
        }
        assert result == {
            "status": "completed",
            "files": [{"path": "t_1.flac", "track_id": "t/1", "format": "flac", "bytes": 5}],
            "source": {"url": "https://music.apple.com/x"},
            "quality_fallback": {"requested": "lossless", "delivered": "aac", "reason": "wrapper_signed_out"},
        }
        assert (out / "t_1.flac").read_bytes() == b"audio"
        assert ctx.logs == ["Attempting apple-music for apple_music: https://music.apple.com/x"]
        assert not list(downloads.iterdir())  # the scratch directory is emptied

    def test_a_plain_download_reports_no_fallback(self, dirs):
        _, out = dirs
        result = run(make_fetch(writes(ext=".m4a"), reports_fallback=True), make_job(), out)
        assert "quality_fallback" not in result
        assert result["files"][0]["format"] == "m4a"

    def test_a_downloader_that_does_not_report_fallbacks_never_claims_one(self, dirs):
        _, out = dirs

        def download(url, output_dir, track_id, settings, log, fallback):
            fallback["fallback"] = "aac"
            return writes(ext=".opus")(url, output_dir, track_id, settings, log, fallback)

        result = run(make_fetch(download), make_job("apple-music"), out)
        assert "quality_fallback" not in result

    def test_a_fallback_without_a_reason_is_a_download_error(self, dirs):
        _, out = dirs

        def download(url, output_dir, track_id, settings, log, fallback):
            fallback["fallback"] = "aac"
            return writes()(url, output_dir, track_id, settings, log, fallback)

        result = run(make_fetch(download, reports_fallback=True), make_job(), out)
        assert result["quality_fallback"]["reason"] == "download_error"

    def test_the_published_file_is_0644_despite_a_0600_source_and_umask(self, dirs):
        _, out = dirs
        old = os.umask(0o077)
        try:
            run(make_fetch(writes(mode=0o600)), make_job(), out)
        finally:
            os.umask(old)
        assert stat.S_IMODE((out / "t_1.flac").stat().st_mode) == 0o644

    def test_a_cleanup_failure_does_not_fail_the_download(self, dirs, monkeypatch):
        _, out = dirs
        monkeypatch.setattr(fetching, "cleanup_download_directory", MagicMock(side_effect=OSError("busy")))
        assert run(make_fetch(writes()), make_job(), out)["status"] == "completed"

    def test_downloader_errors_become_coded_failures(self, dirs):
        _, out = dirs

        def boom(*args):
            raise RuntimeError("Rate limited by Apple Music - please try again later")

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
            run(make_fetch(lambda *a: None), make_job("apple-music"), out)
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
        assert (tmp_path / "kit" / "job-1-1" / "t_1.flac").exists()
