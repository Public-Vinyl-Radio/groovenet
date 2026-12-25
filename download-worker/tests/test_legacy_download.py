"""Downloads the media worker no longer runs (#1678): an old release's job is failed with a reason."""

import pytest
from worker.jobs import legacy_download
from worker.jobs.legacy_download import has_download_urls, reject_legacy_download


@pytest.mark.parametrize(
    "job, expected",
    [
        ({"track_id": "t", "friend_id": 1, "apple_music_url": "https://music.apple.com/track"}, True),
        ({"track_id": "t", "friend_id": 1, "youtube_url": "https://youtu.be/abc"}, True),
        ({"track_id": "t", "friend_id": 1, "soundcloud_url": "https://soundcloud.com/track"}, True),
        ({"track_id": "t", "friend_id": 1}, False),
        ({"track_id": "t", "friend_id": 1, "apple_music_url": ""}, False),
        ({"track_id": "t", "friend_id": 1, "apple_music_url": "  "}, False),
        ({"track_id": "t", "friend_id": 1, "youtube_url": None}, False),
    ],
)
def test_has_download_urls(job, expected):
    assert has_download_urls(job) == expected


def test_a_download_job_fails_with_the_reason_and_is_reported(fake_redis, reported_outcomes):
    job = {"track_id": "t1", "friend_id": 3, "job_id": "j1", "job_type": "download", "youtube_url": "https://y.test"}

    result = reject_legacy_download(job)

    assert result == {"success": False, "error": legacy_download.REASON, "track_id": "t1", "friend_id": 3}
    stored = fake_redis.hgetall("job:j1")
    assert stored["status"] == "failed" and "provider containers" in stored["error"]
    reported_outcomes.assert_called_once_with("j1")


def test_an_apple_upgrade_job_is_failed_the_same_way(fake_redis, reported_outcomes):
    reject_legacy_download({"track_id": "t1", "friend_id": 3, "job_id": "j2", "job_type": "apple-upgrade"})
    assert fake_redis.hget("job:j2", "status") == "failed"


def test_a_job_without_an_id_is_rejected_without_touching_redis(fake_redis, reported_outcomes):
    result = reject_legacy_download({"track_id": "t1", "friend_id": 3})
    assert result["success"] is False
    reported_outcomes.assert_not_called()
    assert fake_redis.keys("job:*") == []
