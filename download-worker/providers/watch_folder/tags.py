"""Read what an audio file says about itself with ffprobe (already in the image)."""

import json
import subprocess
from typing import Any

from groovenet_client.providers import ImportTags

#: ffprobe tag names (lower case) for each field we offer, first hit wins.
TAG_KEYS: dict[str, tuple[str, ...]] = {
    "title": ("title",),
    "artist": ("artist",),
    "album": ("album",),
    "album_artist": ("album_artist", "albumartist"),
    "track_number": ("track", "tracknumber"),
    "isrc": ("isrc", "tsrc"),
    "discogs_release_id": (
        "discogs_release_id",
        "discogs release id",
        "discogs_releaseid",
        "discogs-release-id",
    ),
    "year": ("date", "year", "originaldate"),
}


def tags_from(raw: dict[str, Any]) -> ImportTags:
    """Pick our fields out of a container's and streams' tags, with names compared case-insensitively."""
    lowered = {str(k).lower(): str(v).strip() for k, v in raw.items() if str(v).strip()}
    tags: dict[str, str] = {}
    for field, names in TAG_KEYS.items():
        for name in names:
            if name in lowered:
                tags[field] = lowered[name]
                break
    # A Discogs release is often tagged as its URL: .../release/123456-Name.
    release = tags.get("discogs_release_id")
    if release and not release.isdigit():
        digits = release.rstrip("/").rsplit("/", 1)[-1].split("-", 1)[0]
        if digits.isdigit():
            tags["discogs_release_id"] = digits
        else:
            del tags["discogs_release_id"]
    if "year" in tags:
        tags["year"] = tags["year"][:4]
    return tags  # type: ignore[return-value]


def probe(path: str, timeout: int = 60) -> tuple[ImportTags, float | None, str] | None:
    """(tags, duration seconds, format name) of an audio file, or None when it does not probe as audio."""
    try:
        result = subprocess.run(
            ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        data = json.loads(result.stdout or "{}")
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return None
    streams = data.get("streams") or []
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if audio is None:
        return None
    raw: dict[str, Any] = {}
    for source in (audio.get("tags") or {}, (data.get("format") or {}).get("tags") or {}):
        raw.update({k: v for k, v in source.items() if k not in raw})
    duration = (data.get("format") or {}).get("duration") or audio.get("duration")
    try:
        seconds = round(float(duration), 2) if duration is not None else None
    except (TypeError, ValueError):
        seconds = None
    return tags_from(raw), seconds, str(audio.get("codec_name") or "unknown")
