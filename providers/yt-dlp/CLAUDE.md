# providers/yt-dlp

The yt-dlp download provider (#1681, phase P7 of epic #1665): YouTube and SoundCloud
links, as its own image (`provider-ytdlp`, the compose service of the same name). It
needs no wrapper, no Apple credentials, no Redis and no Postgres: `APP_URL`, a token and one
mounted directory, `/app/incoming` (the audio volume's `.incoming/yt-dlp/`, by subpath). It
claims only `download_queue:yt-dlp`. Its fate in step 4 (P8) is part of the owner's gated
decision, which is why nothing here imports from `download-worker`.

Python 3.12+, managed with `uv`. The loop (heartbeat thread, long-poll claim, lease renewal,
result report, SIGTERM drain) is the kit in `packages/groovenet-python`
(`groovenet_client.provider`); this package is a manifest plus a downloader.

## Layout

```
provider_ytdlp/
  __main__.py     `python -m provider_ytdlp`: Sentry, then kit.run(...)
  manifest.py     id `yt-dlp`, accepts youtube + soundcloud links, health
  download.py     the four-strategy ladder (android, iOS, web, default extraction)
  fetching.py     make_fetch: scratch file -> /app/incoming/<job dir> -> FetchResult
  files.py        0644, scratch cleanup
  usage.py        outbound-call counters (#1520), posted to /api/telemetry/usage
  app_api.py, config.py, observability.py, subprocess_utils.py
tests/
```

`fetching.py`, `files.py`, `usage.py`, `observability.py` and `subprocess_utils.py` started as
copies of `download-worker/common` and `download-worker/providers/{fetching,files}.py`, trimmed
to what yt-dlp uses. They are copied on purpose: the apple-music provider may go private, and
neither image may need the other's source. A fix to shared behaviour (error classification, the
usage payload) needs making in both.

## Downloading

A strategy that exits 0 without producing a file counts as a failure, so the ladder continues.
The job's result lists the file; **the app** validates, places and attaches it and queues
analysis. A provider does not `PATCH` the track or call `/outcome`. A claim is a 90 s lease,
renewed by the kit from a thread while yt-dlp blocks; a provider that is killed stops renewing,
and the app's reaper puts the job back (3 attempts). A 409 on progress or result means the
lease was lost: the kit logs it and moves on.

## Image

`Dockerfile` builds from the **project root** (`docker build -f providers/yt-dlp/Dockerfile .`)
because the client lives in `packages/groovenet-python`. Multi-stage, base images pinned by
digest, same python and uv digests as the other services, uid 1001, read-only root filesystem
in compose (write only `/app/downloads`, `/app/incoming`, `/tmp`, `$HOME`). ffmpeg is the one
runtime package yt-dlp needs for `-x`. The reusable `docker-image.yml` builds it for amd64 and
arm64 with the `provider-ytdlp` smoke test (`.github/scripts/smoke-image.sh`).

## Tests

```bash
uv run --group dev pytest --cov=provider_ytdlp --cov-report=term-missing
```

Coverage is 100% except `app_api.py`'s guard lines. Ruff runs over this directory in
pre-commit (root `ruff.toml`).
