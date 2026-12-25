"""Reading tags with ffprobe for the watch-folder provider (#1679)."""

import json
import subprocess
from types import SimpleNamespace

import pytest
from providers.watch_folder import tags as tags_module
from providers.watch_folder.tags import probe, tags_from


def test_tags_are_found_whatever_their_case_or_spelling():
    tags = tags_from(
        {"TITLE": "Song", "Artist": "Band", "ALBUMARTIST": "Band", "track": "3/12", "TSRC": "USX", "DATE": "1999-05-01"}
    )
    assert tags == {
        "title": "Song",
        "artist": "Band",
        "album_artist": "Band",
        "track_number": "3/12",
        "isrc": "USX",
        "year": "1999",
    }


def test_blank_tags_are_dropped():
    assert tags_from({"title": "  ", "artist": "A"}) == {"artist": "A"}


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("123456", "123456"),
        ("https://www.discogs.com/release/123456-Some-Name", "123456"),
        ("https://www.discogs.com/release/123456/", "123456"),
        ("not a release", None),
    ],
)
def test_discogs_release_id_may_be_a_number_or_a_url(raw, expected):
    tags = tags_from({"discogs_release_id": raw})
    assert tags.get("discogs_release_id") == expected


def ffprobe_output(monkeypatch, payload, returncode=0):
    stdout = payload if isinstance(payload, str) else json.dumps(payload)
    monkeypatch.setattr(
        tags_module.subprocess, "run", lambda *a, **k: SimpleNamespace(stdout=stdout, returncode=returncode)
    )


def test_probe_combines_container_and_stream_tags(monkeypatch):
    ffprobe_output(
        monkeypatch,
        {
            "streams": [{"codec_type": "audio", "codec_name": "flac", "tags": {"title": "Song"}}],
            "format": {"duration": "201.456", "tags": {"artist": "Band", "title": "Container title"}},
        },
    )
    assert probe("x.flac") == ({"title": "Song", "artist": "Band"}, 201.46, "flac")


def test_probe_uses_the_stream_duration_when_the_container_has_none(monkeypatch):
    ffprobe_output(monkeypatch, {"streams": [{"codec_type": "audio", "duration": "10"}], "format": {}})
    assert probe("x.wav") == ({}, 10.0, "unknown")


def test_probe_duration_may_be_unreadable(monkeypatch):
    ffprobe_output(monkeypatch, {"streams": [{"codec_type": "audio"}], "format": {"duration": "n/a"}})
    assert probe("x.mp3")[1] is None


@pytest.mark.parametrize("payload", [{"streams": [{"codec_type": "video"}]}, {}, "not json"])
def test_probe_is_none_for_what_is_not_audio(monkeypatch, payload):
    ffprobe_output(monkeypatch, payload)
    assert probe("x.jpg") is None


def test_probe_is_none_when_ffprobe_fails(monkeypatch):
    def boom(*_a, **_k):
        raise subprocess.TimeoutExpired("ffprobe", 1)

    monkeypatch.setattr(tags_module.subprocess, "run", boom)
    assert probe("x.flac") is None
