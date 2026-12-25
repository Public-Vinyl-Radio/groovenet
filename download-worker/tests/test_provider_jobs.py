"""Claiming provider jobs over REST and reporting their files (#1677)."""

import os
from unittest.mock import MagicMock

import pytest
from groovenet_client import GroovenetApiError
from worker import provider_jobs
from worker.provider_jobs import (
    FetchFailed,
    LeaseKeeper,
    claim_provider_jobs,
    classify_error,
    failed,
    fetch,
    run_provider_job,
)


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
    incoming = tmp_path / "audio" / ".incoming"
    monkeypatch.setattr(provider_jobs, "DOWNLOAD_DIR", str(downloads))
    monkeypatch.setattr(provider_jobs, "INCOMING_ROOT", str(incoming))
    return downloads, incoming


def fake_download(content=b"audio", ext=".flac"):
    def download(url, output_dir, track_id, *args, **kwargs):
        path = os.path.join(output_dir, f"{track_id.replace('/', '_')}{ext}")
        with open(path, "wb") as f:
            f.write(content)
        return path

    return download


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


class TestFetch:
    def test_apple_music_job_lands_in_its_incoming_directory(self, dirs, monkeypatch):
        downloads, incoming = dirs
        seen = {}

        def gamdl(url, output_dir, track_id, settings, log_sink=None, fallback_info=None):
            seen.update(url=url, track_id=track_id, settings=settings)
            fallback_info.update({"fallback": "aac", "fallback_reason": "wrapper_signed_out"})
            return fake_download()(url, output_dir, track_id)

        monkeypatch.setattr(provider_jobs, "download_with_gamdl", gamdl)
        log: list[str] = []

        result = fetch(make_job(), log)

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
        assert (incoming / "apple-music" / "job-1-1" / "t_1.flac").read_bytes() == b"audio"
        assert log == ["Attempting apple-music for apple_music: https://music.apple.com/x"]
        assert not list(downloads.iterdir())  # the scratch directory is emptied

    def test_a_plain_download_reports_no_fallback(self, dirs, monkeypatch):
        monkeypatch.setattr(provider_jobs, "download_with_gamdl", fake_download(ext=".m4a"))
        result = fetch(make_job(), [])
        assert "quality_fallback" not in result
        assert result["files"][0]["format"] == "m4a"

    def test_yt_dlp_job_uses_the_ytdlp_ladder(self, dirs, monkeypatch):
        monkeypatch.setattr(provider_jobs, "download_with_ytdlp", fake_download(ext=".opus"))
        job = make_job("yt-dlp", source={"url": "https://youtu.be/x", "link_kind": "youtube"}, options={})
        result = fetch(job, [])
        assert result["files"][0]["format"] == "opus"
        assert "quality_fallback" not in result

    def test_a_cleanup_failure_does_not_fail_the_download(self, dirs, monkeypatch):
        monkeypatch.setattr(provider_jobs, "download_with_gamdl", fake_download())
        monkeypatch.setattr(provider_jobs, "cleanup_download_directory", MagicMock(side_effect=OSError("busy")))
        assert fetch(make_job(), [])["status"] == "completed"

    def test_downloader_errors_become_coded_failures(self, dirs, monkeypatch):
        def boom(*args, **kwargs):
            raise RuntimeError("Rate limited by Apple Music - please try again later")

        monkeypatch.setattr(provider_jobs, "download_with_gamdl", boom)
        with pytest.raises(FetchFailed) as caught:
            fetch(make_job(), [])
        assert (caught.value.code, caught.value.retryable) == ("rate_limited", True)

    def test_no_file_is_an_internal_failure(self, dirs, monkeypatch):
        monkeypatch.setattr(provider_jobs, "download_with_ytdlp", lambda *a, **k: None)
        with pytest.raises(FetchFailed, match="no file") as caught:
            fetch(make_job("yt-dlp"), [])
        assert caught.value.code == "internal"

    def test_refuses_jobs_it_cannot_run(self, dirs):
        with pytest.raises(FetchFailed) as caught:
            fetch(make_job(source=None), [])
        assert caught.value.code == "invalid_job"
        with pytest.raises(FetchFailed, match="does not run provider bandcamp"):
            fetch(make_job("bandcamp"), [])
        no_tracks = make_job()
        no_tracks["target"]["tracks"] = []
        with pytest.raises(FetchFailed):
            fetch(no_tracks, [])

    def test_a_track_id_never_escapes_the_output_directory(self, dirs, monkeypatch):
        _, incoming = dirs
        job = make_job()
        job["target"]["tracks"][0]["track_id"] = "../../etc/passwd"
        monkeypatch.setattr(provider_jobs, "download_with_gamdl", fake_download())
        result = fetch(job, [])
        name = result["files"][0]["path"]
        assert "/" not in name and not name.startswith(".")
        assert (incoming / "apple-music" / "job-1-1" / name).exists()
        assert provider_jobs._safe_name("...") == "_"
        assert provider_jobs._safe_name("") == "_"


def test_failed_describes_the_error():
    assert failed(FetchFailed("not_found", "gone")) == {
        "status": "failed",
        "error": {"code": "not_found", "message": "gone", "retryable": False},
        "files": [],
    }


class TestLeaseKeeper:
    def test_renews_on_entry_and_on_its_interval(self, monkeypatch):
        client = MagicMock()
        keeper = LeaseKeeper(make_job(lease_seconds=3), client)
        assert keeper.interval == 1.0
        with keeper:
            keeper.progress = 40
            keeper.renew(["a line"])
        calls = client.report_provider_progress.call_args_list
        assert calls[0].args == ("job-1", {"progress": 5})
        assert calls[-1].args == ("job-1", {"progress": 40, "log": ["a line"]})
        assert calls[-1].kwargs == {"timeout": provider_jobs.REQUEST_TIMEOUT}

    def test_the_thread_keeps_renewing_until_stopped(self):
        client = MagicMock()
        keeper = LeaseKeeper(make_job(lease_seconds=3), client)
        keeper.interval = 0.01
        with keeper:
            for _ in range(200):
                if client.report_provider_progress.call_count >= 3:
                    break
                keeper._stop.wait(0.01)
        assert client.report_provider_progress.call_count >= 3

    def test_a_409_marks_the_lease_lost(self):
        client = MagicMock()
        client.report_provider_progress.side_effect = GroovenetApiError(409, "no longer leased")
        keeper = LeaseKeeper(make_job(), client)
        keeper.renew()
        assert keeper.lost is True

    @pytest.mark.parametrize("error", [GroovenetApiError(500, "down"), ConnectionError("down")])
    def test_other_failures_are_logged_not_fatal(self, error):
        client = MagicMock()
        client.report_provider_progress.side_effect = error
        keeper = LeaseKeeper(make_job(), client)
        keeper.renew()
        assert keeper.lost is False


class TestRunProviderJob:
    @pytest.fixture
    def clients(self):
        return MagicMock(), MagicMock()

    def test_reports_the_files_it_fetched(self, clients, monkeypatch):
        client, keeper = clients
        result = {"status": "completed", "files": [], "source": {"url": "u"}}
        monkeypatch.setattr(provider_jobs, "fetch", lambda job, log: log.append("a line") or result)
        client.report_provider_result.return_value = {"outcome": "completed"}

        run_provider_job(make_job(), client, keeper)

        client.report_provider_result.assert_called_once_with("job-1", result, timeout=60)
        # Entry, then the final renewal carrying the log lines, on the lease thread's own client.
        sent = [c.args[1] for c in keeper.report_provider_progress.call_args_list]
        assert sent[0] == {"progress": 5}
        assert sent[-1] == {"progress": 90, "log": ["a line"]}
        client.report_provider_progress.assert_not_called()

    def test_a_failed_fetch_is_reported_as_a_coded_failure(self, clients, monkeypatch):
        client, keeper = clients
        monkeypatch.setattr(provider_jobs, "fetch", MagicMock(side_effect=FetchFailed("auth_required", "signed out")))
        client.report_provider_result.return_value = {"outcome": "requeued"}

        run_provider_job(make_job(), client, keeper)

        result = client.report_provider_result.call_args.args[1]
        assert result["status"] == "failed"
        assert result["error"] == {"code": "auth_required", "message": "signed out", "retryable": False}
        log = keeper.report_provider_progress.call_args_list[-1].args[1]["log"]
        assert log == ["FAILED with apple-music: signed out"]

    def test_a_crash_still_ends_the_job(self, clients, monkeypatch):
        client, keeper = clients
        captured = MagicMock()
        monkeypatch.setattr(provider_jobs, "capture_exception", captured)
        monkeypatch.setattr(provider_jobs, "fetch", MagicMock(side_effect=KeyError("oops")))

        run_provider_job(make_job(), client, keeper)

        assert client.report_provider_result.call_args.args[1]["error"]["code"] == "internal"
        captured.assert_called_once()

    def test_a_lost_lease_skips_the_final_renewal_and_a_refused_result_is_not_an_error(self, clients, monkeypatch):
        client, keeper = clients
        keeper.report_provider_progress.side_effect = GroovenetApiError(409, "gone")
        monkeypatch.setattr(provider_jobs, "fetch", lambda job, log: {"status": "completed", "files": []})
        client.report_provider_result.side_effect = GroovenetApiError(409, "gone")
        captured = MagicMock()
        monkeypatch.setattr(provider_jobs, "capture_exception", captured)

        run_provider_job(make_job(), client, keeper)

        assert keeper.report_provider_progress.call_count == 1  # entry only
        captured.assert_not_called()

    @pytest.mark.parametrize("error", [GroovenetApiError(500, "down"), ConnectionError("down")])
    def test_a_result_that_cannot_be_reported_is_captured_not_raised(self, clients, monkeypatch, error):
        client, keeper = clients
        monkeypatch.setattr(provider_jobs, "fetch", lambda job, log: {"status": "completed", "files": []})
        client.report_provider_result.side_effect = error
        captured = MagicMock()
        monkeypatch.setattr(provider_jobs, "capture_exception", captured)

        run_provider_job(make_job(), client, keeper)

        captured.assert_called_once()


class TestClaimProviderJobs:
    @pytest.fixture
    def client(self, monkeypatch):
        client = MagicMock()
        monkeypatch.setattr(provider_jobs, "get_groovenet_client", lambda: client)
        monkeypatch.setattr(provider_jobs, "_keeper_client", lambda url: "keeper")
        monkeypatch.setattr(provider_jobs, "_last_claim_warning", float("-inf"))
        return client

    def test_runs_a_job_from_each_queue_without_waiting(self, client, monkeypatch):
        jobs = {"apple-music": make_job(), "yt-dlp": make_job("yt-dlp")}
        client.next_provider_job.side_effect = lambda provider, wait, timeout: jobs[provider]
        ran = []
        monkeypatch.setattr(provider_jobs, "run_provider_job", lambda job, c, k: ran.append((job["provider"], c, k)))

        assert claim_provider_jobs() is True

        assert ran == [("apple-music", client, "keeper"), ("yt-dlp", client, "keeper")]
        client.next_provider_job.assert_any_call("apple-music", 0, timeout=provider_jobs.REQUEST_TIMEOUT)

    def test_is_false_with_nothing_queued(self, client):
        client.next_provider_job.return_value = None
        assert claim_provider_jobs() is False

    def test_an_app_without_the_route_is_warned_about_rarely(self, client, monkeypatch):
        client.next_provider_job.side_effect = GroovenetApiError(404, "not found")
        warning = MagicMock()
        monkeypatch.setattr(provider_jobs.logger, "warning", warning)

        assert claim_provider_jobs() is False
        assert claim_provider_jobs() is False

        assert warning.call_count == 1  # two providers, two passes, one warning
        assert client.next_provider_job.call_count == 4

    def test_keeper_client_is_cached_per_app_url(self, monkeypatch):
        monkeypatch.setattr(provider_jobs, "GroovenetClient", MagicMock())
        provider_jobs._keeper_client.cache_clear()
        assert provider_jobs._keeper_client("http://a") is provider_jobs._keeper_client("http://a")
        provider_jobs._keeper_client.cache_clear()
