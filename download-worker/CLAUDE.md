# download-worker

One image, three processes (#1678, epic #1665): the **core media worker**, which pops
analysis, cover-art and duration jobs off Redis, runs them through essentia-api and writes
the results back through the app's REST API; and two providers, `python -m providers.apple_music`
(gamdl) and `python -m providers.watch_folder`. A download provider claims jobs from the app
over REST and writes files into its own incoming directory. yt-dlp is not in this image: it is
its own provider image, `providers/yt-dlp` (#1681). None of them has an HTTP server. The media worker's liveness is a Redis heartbeat key that the
container HEALTHCHECK reads; a provider's is an "alive" file its heartbeat thread touches
(`groovenet_client.provider.healthcheck`).

Python 3.12+, managed with `uv`.

## Layout

```
common/              shared by both sides, imports neither: logger (names the kit's), the
                     GroovenetClient (usage, Sentry, subprocess live in the provider kit)
worker/              the core media worker
  main.py            loop, dispatch, heartbeat, startup probe
  config.py          redis_conn, HEARTBEAT_KEY/TTL (re-exports the logger)
  healthcheck.py     `python -m worker.healthcheck` for HEALTHCHECK
  redis_utils.py     job status + log append
  audio_utils.py     ffprobe wrappers, local file fetch
  track_api.py       Essentia call + writes back via groovenet_client
  types.py           JobData / JobResult TypedDicts
  jobs/
    analyze.py       analyse an already-local file
    cover_art.py     extract embedded art (track); the album job asks the app
                     to match it against the Discogs cover (#494)
    duration.py      fix a wrong duration
    legacy_download.py  fails a `download`/`apple-upgrade` job it can no longer run
providers/           download providers; nothing here imports `worker`
  apple_music/       __main__ (the process), manifest (health, settings schema),
                     download (gamdl), lossless, wrapper, wrapper_cli
```

The provider loop itself (heartbeat thread, long-poll claim, lease renewal, result report,
SIGTERM drain) is the kit in `packages/groovenet-python` (`groovenet_client.provider`); a
provider is a manifest plus a downloader. The helpers a provider shares (`make_fetch`, file
discovery and publishing, usage counters, optional Sentry, `run_subprocess`) are the kit's too
(#1709), so a provider outside this repo copies nothing; the media worker imports usage,
Sentry and `run_subprocess` from there as well.

## The media loop

`main()` is deliberately thin: startup probe, then `while True: run_once()`
with the backoff. Everything else is a named function you can call directly in a
test:

|                      |                                                     |
| -------------------- | --------------------------------------------------- |
| `normalize_job_type` | job_type as the dispatch table keys it              |
| `select_handler`     | routing: explicit type, then content-based fallback |
| `verify_redis`       | startup probe, returns bool                         |
| `write_heartbeat`    | liveness key; failure is logged, never fatal        |
| `process_job`        | parse one payload and run its handler               |
| `run_once`           | one pass of the loop                                |

Routing is a `JOB_HANDLERS` dict keyed by the aliases the queue may use (both
`fix-duration` and `fix_duration`, and so on). A job with no recognised type
that names `local_audio_url` but no remote URL is analysed in place. A `download` or
`apple-upgrade` job (from the release before the split, or queued while no provider was
claiming) cannot be served any more: `reject_legacy_download` fails it with the reason and
reports the outcome, rather than leaving it in the queue.

Errors are caught at three levels on purpose: a bad heartbeat is logged and
ignored, a bad job is logged and skipped so one payload cannot stop the worker,
and a connection error backs off 5s while anything else backs off 1s.

## Queue contract

The media jobs are on the Redis list **`download_queue`** (underscore, not hyphen):
`analyze-local`, `extract-cover-art(-album)`, `fix-duration`. Downloads are not: the app
queues them on `download_queue:<provider>` and the providers claim them over REST (below).

```bash
docker compose exec redis redis-cli LLEN download_queue
docker compose logs -f download-worker provider-apple-music provider-ytdlp  # the last is its own image
```

## Downloading (providers)

`provider-apple-music` is a compose service in the `downloads` profile running this image with its
own `command`; `provider-ytdlp` sits beside it in the same profile but runs the `provider-ytdlp`
image (`providers/yt-dlp/CLAUDE.md`). It needs `APP_URL`, a token and
**one mounted directory**, `/app/incoming`: the audio volume's `.incoming/<provider>/`,
mounted by subpath, so a provider can neither read nor write the library. No Redis, no
Postgres. A bind-mounted audio directory needs the `/app/incoming` entry overridden with
`<audio dir>/.incoming/<provider>:/app/incoming`. Each has its own scratch volumes
(`/app/downloads` is wiped after every job, so they must not share one).

`provider-watch-folder` (profile `imports`, `python -m providers.watch_folder`, #1679) is the
import provider: `kind: "import"`, no jobs. It mounts `IMPORT_DIR` **read-only** and scans it
every `IMPORT_SCAN_SECONDS` (300; `scanner.py`), not with inotify (unreliable on Docker Desktop
and network shares). A file is offered once its size and mtime agree across two scans, with its
ffprobe tags, duration and sha256, to `POST /api/providers/watch-folder/offers`. **The app
matches** (`importMatchService`: Discogs release id, ISRC, album artist + album + track,
artist + title within 3 s); anything not confident waits on the Imports page. It then asks
`offers/next` for accepted offers, copies each file into its own incoming directory and reports
it; the app attaches the copy. Originals are never moved, renamed or deleted. It runs from the
kit's `tick` (the kit's claim loop finds no jobs for it), so the kit is unchanged. Seen files
live in memory: after a restart it rehashes and the app answers `known`.

`download.py` in a provider holds the downloader; here that is gamdl, for Apple Music. yt-dlp's
four-strategy ladder moved to `providers/yt-dlp/` with the rest of that provider (#1681).

gamdl (4.x) runs **in-process through its Python API** (`run_gamdl`:
`AppleMusicApi` → `MediaResolver.from_url` → `Downloader.download`), not as a
CLI subprocess. `gamdl rip` reports results only through a Rich UI: already
exists and not found are both "skipped" and exit 0, and paths wrap. The API
returns each track's status and path and raises typed errors, which
`describe_gamdl_error` turns into the messages the app shows (auth, not found,
region, rate limit, subscription). A track the storefront can't play is skipped
so the rest of an album still downloads; any other error stops the run. The
whole call is bounded by `GAMDL_TIMEOUT_SECONDS` (600).

gamdl needs a cookie file. `resolve_gamdl_cookie_file()` checks
`GAMDL_COOKIE_FILE` first, then two legacy paths under `/app/cookies/`.
`usable_gamdl_cookie_file()` rejects a missing, empty or non-Apple file, and the
job then fails with "Authentication failed - no usable Apple Music cookie file".

Dependencies are `gamdl[widevine]`, never `[playready]`: every HLS `aac` track
tested in #1291 decrypted through Widevine (none used the generic FairPlay key
gamdl decrypts on its own, and without pywidevine they fail with "Widevine
backend not installed"), and pyplayready pins an old `cryptography`. The
URL-mismatch guard compares the song and album IDs in the URL with what Apple's
catalog returned and logs `URL MISMATCH` to the job; it never fails the job.

Audio quality is one of `best`, `high`, `standard`, `lossless`. The first
three use AAC on cookies. Lossless uses Wrapper v2 **1.0.0** with exactly
`apple-music-1109-x86_64` (amd64) or `apple-music-1109-arm64-v8a` (ARM64),
matching the worker's architecture, checked at startup and before each lossless
session. `just wrapper-build <package> [--arch x86_64|aarch64]` defaults to the
host architecture. ARM64 builds apply the pinned local explicit-symbol-scope
compatibility patch to avoid the API 22 linker's GNU-only-vDSO crash; the Android
and Apple binaries stay unchanged. See the runbook for validation boundaries.
Mac worktrees select the ARM64 image automatically, while
beelink/production keeps the amd64 default. `COMPOSE_PROFILES` containing `lossless` enables the default internal
URL; explicit `GAMDL_WRAPPER_URL` overrides it. Startup readiness failures warn
without stopping AAC. No worker path prompts for Apple credentials.

`sample_rate_cap` defaults to 48000 Hz. At up to 48 kHz, request `alac-lossless,aac`;
above that, `alac-hires,alac-lossless,aac`. gamdl 4.1.1 selects a tier, not an exact
rate. The FLAC converter downsamples only when the source exceeds the cap, keeps
24-bit depth, and preserves tags/covers. At or below the cap conversion is
bit-exact. `lossless_fallback` defaults true: any failed lossless attempt retries
once as AAC with cookies and logs that decision. False preserves a clear failure.
The unused `audio_format` setting and queue field are removed. See
`docs/lossless-alac.md` for the owner-only build/login/runbook and verification
boundary. Stub tests use a local HTTP server; no APK or real wrapper is needed.

**Visibility (#1392).** Apple can end the wrapper session at any time, and the fallback
above would otherwise hide it. A fallback records `fallback: "aac"` and
`fallback_reason` (`wrapper_signed_out` or `download_error`) in the job result, and the
Jobs page shows "Completed: AAC fallback". The app cannot reach the wrapper (an
internal-only sidecar), so the provider reports the session itself: `session_state` runs
at startup and every `WRAPPER_CHECK_INTERVAL` (120 s) from the claim loop's `tick`, and
`record_wrapper_session` keeps `(signed_in | signed_out | unreachable, time)` for the
provider's `session` health check. The app reads it for the System page and
`GET /api/health/wrapper` (`wrapperSessionService.ts`). An install with no wrapper never
reports a check, so nothing shows.

**Provider registry and queues (#1676, #1677, #1678).** The kit sends each provider's manifest
and health to `PUT /api/providers/{id}` every 30 s from a thread (a download blocks the loop for
minutes, and the app calls a provider down after 90 s of silence). The wrapper session is the
`apple-music` provider's `session` check (`manifest.apple_music_health`); a lost session makes it
`degraded` (downloads still arrive, as AAC), never `down`. The `wrapper:session` Redis key is no
longer written: a provider has no Redis, and the app reads the session check instead (an older
app's System page shows no wrapper row while the old release runs).

The app routes a download to `download_queue:<provider>` when a provider that is claiming accepts
one of the track's links (apple music first, then YouTube, then SoundCloud; a failure moves to the
next link); an Apple upgrade (#1053) is the same job with `replace`. The kit asks for jobs through
`POST /api/providers/{id}/jobs/next` (a long poll, 10 s). A claim is a **lease** (90 s): the kit
renews it from a thread with `progress` calls while gamdl or yt-dlp blocks, and a provider that
dies stops renewing, so the app's reaper puts the job back (3 attempts). `make_fetch` runs the
downloader into `/app/downloads`, moves the file into `/app/incoming/<job output dir>/`, and the
result lists it; **the app** then validates, places and attaches it, picks the primary file
(FLAC first) and queues analysis. A provider does not `PATCH` the track, move into the library,
enqueue analysis or call `/outcome`. A 409 on progress or result means the lease was lost: the
kit logs it and moves on. Per-library settings arrive as the job's `options`, under the job field
names `download_with_gamdl` reads; `APPLE_MUSIC_SETTINGS` in `manifest.py` is their schema.

## Apple upgrade (#1053)

The app queues an upgrade as a provider job for `apple-music` with `replace: {local_audio_url}`;
the provider only fetches the Apple file, and the app's attach service (policy `replace`) keeps
the old file until the track row has accepted the new one. The worker no longer has an
`apple-upgrade` handler: one that reaches `download_queue` is failed by `reject_legacy_download`.

## Talking to the app

Every call to the app uses the shared `GroovenetClient` from `common/app_api.py`
and sends `X-Groovenet-Client: worker`, so the analytics events it causes count as pipeline work, not
as someone using the web app. When a legacy job is failed, `report_job_outcome`
POSTs `/api/jobs/{job_id}/outcome` with no body — the app reads the outcome from
the job's Redis record, so it must be called after `update_job_status` writes the
terminal status. Best-effort: a failed report is logged, never fails the job.

## Tests

```bash
uv run --group dev pytest                     # ~540 tests
uv run --group dev pytest --cov=. --cov-report=term-missing
```

Coverage sits at ~98%. `tests/conftest.py` provides a `fake_redis` fixture
(fakeredis) and patches `redis_conn` everywhere it is held.

Two things worth knowing when adding tests:

- `run_once` blocks for `BRPOP_TIMEOUT` on an empty queue. Monkeypatch it, or a
  two-test file costs ten seconds.
- `analyze_audio_file` writes its WAV into `AUDIO_DIR` (default `/app/audio`),
  which is env-configurable — point it at `tmp_path`.

## Gotchas

- `worker/main.py` holds `redis_conn` as a module global. Patch
  `worker.main.redis_conn`, not the config module.
- The heartbeat only stays fresh because `brpop` wakes every `BRPOP_TIMEOUT`
  seconds. Lengthening that timeout without raising `HEARTBEAT_TTL` will make
  the container look unhealthy — and it must stay under `SOCKET_TIMEOUT`, or
  the socket read times out racing the server-side block and the loop takes a
  `TimeoutError` on every idle cycle. Both live in `config.py` for that reason.
- **The root filesystem is read-only** (#1074). Write only to the volumes
  (`/app/audio`, `/app/cookies`, `/app/essentia-data`, covers), `/app/downloads`
  and `/tmp` (both disk-backed scratch volumes) and `$HOME` (a tmpfs). Anything
  else raises `Read-only file system`.
- **The image is multi-stage.** A builder stage (`build-essential`, `git`, `uv sync`) makes `/opt/venv`; the final stage has only `ffmpeg` and `mediainfo` and copies the venv in. A new dependency that needs a compiler is fine; one that needs a runtime shared library must add it to the final stage (`gamdl --help` in the smoke test catches this). The venv installs the client editable from `/app/packages/groovenet-python`, so both stages keep it at that path. No `curl` or `git` at runtime.
- Ruff runs over this directory in pre-commit; config is the root `ruff.toml`.

## Usage counters (#1520)

`usage.record_call` runs once per outside call: each gamdl run (`apple_music`) and the Essentia
request (`essentia`, tagged `internal`), all `op` `download` or `analyze`. It
prints one `evt: "outbound"` JSON line (same labels as the app's `outboundFetch`,
plus `bytes` for downloads) and bumps an in-memory counter per
`(hour, provider, op, source, outcome)`. `run_once` calls `maybe_flush` and the
counters go to `POST /api/telemetry/usage` through `GroovenetClient.post_usage`
at most every 60 s, and on shutdown. A failed POST drops the batch with a warning,
never retries (the server adds to its rows) and never fails a job. A rate limit
shows only in stderr or the error text, so `stderr_outcome` and `error_outcome`
match it there.
