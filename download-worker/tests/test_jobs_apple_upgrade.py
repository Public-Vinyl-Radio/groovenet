"""Apple upgrade job (#1053): the old file survives until the Apple file is safe. Fake downloads only."""

import json
import os
from unittest.mock import Mock

import pytest
from worker import audio_utils
from worker.jobs import apple_upgrade

JOB = {
    "track_id": "t1",
    "friend_id": 1,
    "job_id": "j1",
    "apple_music_url": "https://music.apple.com/song/1",
    "local_audio_url": "t1.opus",
}


@pytest.fixture
def env(tmp_path, monkeypatch):
    audio, dl = tmp_path / "audio", tmp_path / "downloads"
    audio.mkdir()
    dl.mkdir()
    monkeypatch.setenv("AUDIO_DIR", str(audio))
    monkeypatch.setattr(apple_upgrade, "DOWNLOAD_DIR", str(dl))
    (audio / "t1.opus").write_bytes(b"youtube")
    client = Mock()
    monkeypatch.setattr(apple_upgrade, "get_groovenet_client", lambda: client)
    monkeypatch.setattr(apple_upgrade, "probe_audio_file", lambda p: {"codec": "alac", "duration": 200.0})

    def fake_gamdl(url, out, track_id, job_data, log_sink=None, fallback_info=None):
        path = os.path.join(out, "song.m4a")
        with open(path, "wb") as f:
            f.write(b"apple")
        return path

    monkeypatch.setattr(apple_upgrade, "download_with_gamdl", fake_gamdl)
    return audio, dl, client


def status(fake_redis):
    return fake_redis.hgetall("job:j1")


def test_success_swaps_then_removes_old_file(env, fake_redis, reported_outcomes):
    audio, dl, client = env
    result = apple_upgrade.upgrade_to_apple(dict(JOB))
    assert result["success"] and result["local_audio_url"] == "t1-apple.m4a"
    assert (audio / "t1-apple.m4a").read_bytes() == b"apple"
    assert not (audio / "t1.opus").exists()
    assert not (audio / "t1-apple.m4a.part").exists()
    client.update_track.assert_called_once_with(
        {"track_id": "t1", "friend_id": 1, "local_audio_url": "t1-apple.m4a", "audio_source": "apple_music"}
    )
    assert list(dl.iterdir()) == []
    queued = json.loads(fake_redis.rpop("download_queue"))
    assert queued["job_type"] == "analyze-local" and queued["local_audio_url"] == "t1-apple.m4a"
    assert status(fake_redis)["status"] == "completed"
    assert json.loads(status(fake_redis)["result"])["old_file_removed"] is True
    reported_outcomes.assert_called_once_with("j1")


def test_same_extension_never_overwrites_the_old_file(env, fake_redis):
    audio, _, client = env
    (audio / "t1.m4a").write_bytes(b"youtube-m4a")
    seen = {}
    client.update_track.side_effect = lambda u: seen.update(old=(audio / "t1.m4a").read_bytes())
    apple_upgrade.upgrade_to_apple({**JOB, "local_audio_url": "t1.m4a"})
    assert seen["old"] == b"youtube-m4a"  # still intact when the app was asked to swap
    assert not (audio / "t1.m4a").exists() and (audio / "t1-apple.m4a").read_bytes() == b"apple"


def test_download_failure_keeps_old_file(env, fake_redis, monkeypatch, reported_outcomes):
    audio, dl, client = env

    def boom(*a, **k):
        raise Exception("Authentication failed")

    monkeypatch.setattr(apple_upgrade, "download_with_gamdl", boom)
    result = apple_upgrade.upgrade_to_apple(dict(JOB))
    assert not result["success"]
    assert (audio / "t1.opus").read_bytes() == b"youtube"
    client.update_track.assert_not_called()
    job = status(fake_redis)
    assert job["status"] == "failed" and "Authentication failed" in job["error"] and "kept" in job["error"]
    assert list(dl.iterdir()) == [] and fake_redis.llen("download_queue") == 0
    reported_outcomes.assert_called_once_with("j1")


def test_no_file_from_gamdl_fails(env, monkeypatch):
    audio, _, client = env
    monkeypatch.setattr(apple_upgrade, "download_with_gamdl", lambda *a, **k: None)
    assert not apple_upgrade.upgrade_to_apple(dict(JOB))["success"]
    assert (audio / "t1.opus").exists()
    client.update_track.assert_not_called()


def test_bad_probe_keeps_old_file_and_publishes_nothing(env, monkeypatch):
    audio, dl, client = env

    def bad(path):
        raise Exception("no readable audio stream")

    monkeypatch.setattr(apple_upgrade, "probe_audio_file", bad)
    result = apple_upgrade.upgrade_to_apple(dict(JOB))
    assert not result["success"] and "no readable audio stream" in result["error"]
    assert sorted(p.name for p in audio.iterdir()) == ["t1.opus"]
    client.update_track.assert_not_called()


def test_app_rejecting_swap_rolls_back_new_file(env, fake_redis):
    audio, _, client = env
    client.update_track.side_effect = Exception("400 Local audio file not found")
    result = apple_upgrade.upgrade_to_apple(dict(JOB))
    assert not result["success"]
    assert sorted(p.name for p in audio.iterdir()) == ["t1.opus"]
    assert (audio / "t1.opus").read_bytes() == b"youtube"
    assert fake_redis.llen("download_queue") == 0


def test_old_file_removal_failure_is_not_a_job_failure(env, fake_redis, monkeypatch):
    audio, _, _ = env
    monkeypatch.setattr(apple_upgrade.os, "unlink", Mock(side_effect=OSError("denied")))
    result = apple_upgrade.upgrade_to_apple(dict(JOB))
    assert result["success"] and result["old_file_removed"] is False
    assert (audio / "t1-apple.m4a").exists()


def test_missing_old_file_still_swaps(env):
    audio, _, _ = env
    (audio / "t1.opus").unlink()
    result = apple_upgrade.upgrade_to_apple(dict(JOB))
    assert result["success"] and result["old_file_removed"] is False


def test_analysis_enqueue_failure_is_reported(env, fake_redis, monkeypatch):
    monkeypatch.setattr(apple_upgrade, "enqueue_analyze_job", Mock(side_effect=Exception("redis down")))
    result = apple_upgrade.upgrade_to_apple(dict(JOB))
    assert result["success"] and result["analysis_status"] == "failed"
    assert "analysis_job_id" not in result


@pytest.mark.parametrize(
    "patch, message",
    [
        ({"apple_music_url": " "}, "no Apple Music link"),
        ({"local_audio_url": ""}, "no local file"),
        ({"local_audio_url": "../etc/passwd"}, "no local file"),
        ({"local_audio_url": "t1-apple.m4a"}, "already uses"),
    ],
)
def test_invalid_jobs_fail_without_downloading(env, patch, message):
    audio, _, client = env
    (audio / "t1-apple.m4a").write_bytes(b"x")
    result = apple_upgrade.upgrade_to_apple({**JOB, **patch})
    assert not result["success"] and message in result["error"]
    client.update_track.assert_not_called()
    assert (audio / "t1-apple.m4a").exists()  # an unrelated existing file is never touched


def test_remove_quietly_handles_directories_and_errors(tmp_path, monkeypatch):
    d = tmp_path / "d"
    d.mkdir()
    (d / "f").write_text("x")
    apple_upgrade._remove_quietly(str(d))
    assert not d.exists()
    f = tmp_path / "f"
    f.write_text("x")
    monkeypatch.setattr(apple_upgrade.os, "unlink", Mock(side_effect=OSError("no")))
    apple_upgrade._remove_quietly(str(f))
    assert _bare(None) == "" and _bare("a/b") == "" and _bare("..") == ""


def _bare(v):
    return apple_upgrade._bare_filename(v)


class TestProbe:
    def test_ok(self, tmp_path, monkeypatch, completed_process):
        f = tmp_path / "a.m4a"
        f.write_bytes(b"x")
        out = json.dumps({"streams": [{"codec_name": "aac"}], "format": {"duration": "12.5"}})
        monkeypatch.setattr(audio_utils, "run_subprocess", lambda *a, **k: completed_process(stdout=out))
        assert audio_utils.probe_audio_file(str(f)) == {"codec": "aac", "duration": 12.5}

    @pytest.mark.parametrize(
        "proc",
        [
            dict(returncode=1, stderr="bad"),
            dict(stdout="{}"),
            dict(stdout=json.dumps({"streams": [], "format": {"duration": "1"}})),
            dict(stdout=json.dumps({"streams": [{"codec_name": "aac"}], "format": {"duration": "0"}})),
        ],
    )
    def test_rejects(self, tmp_path, monkeypatch, completed_process, proc):
        f = tmp_path / "a.m4a"
        f.write_bytes(b"x")
        monkeypatch.setattr(audio_utils, "run_subprocess", lambda *a, **k: completed_process(**proc))
        with pytest.raises(Exception):
            audio_utils.probe_audio_file(str(f))

    def test_missing_or_empty(self, tmp_path):
        (tmp_path / "e").write_bytes(b"")
        for name in ("nope", "e"):
            with pytest.raises(Exception, match="missing or empty"):
                audio_utils.probe_audio_file(str(tmp_path / name))


def test_job_type_routes_to_the_upgrade_handler():
    from worker.main import select_handler

    for kind in ("apple-upgrade", "apple_upgrade"):
        assert select_handler({"track_id": "t", "friend_id": 1, "job_type": kind}) is apple_upgrade.upgrade_to_apple
