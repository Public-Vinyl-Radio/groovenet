# download-worker

Pops jobs off Redis, downloads audio, runs it through essentia-api, and writes
the results back through the app's REST API. No HTTP server of its own —
liveness is a Redis heartbeat key that the container HEALTHCHECK reads.

Python 3.12+, managed with `uv`.

## Layout

```
worker/
  main.py            loop, dispatch, heartbeat, startup probe
  config.py          logger, redis_conn, HEARTBEAT_KEY/TTL
  healthcheck.py     `python -m worker.healthcheck` for HEALTHCHECK
  redis_utils.py     job status + log append
  subprocess_utils.py
  audio_utils.py     ffprobe wrappers, local file fetch, cleanup
  app_api.py         shared GroovenetClient / requests.Session
  providers.py       registers `apple-music` and `yt-dlp` with the app (#1676)
  provider_jobs.py   claims their leased jobs over REST and reports files (#1677)
  usage.py           outbound-call counters: JSON log line + batched POST (#1520)
  track_api.py       Essentia call + writes back via groovenet_client
  types.py           JobData / JobResult TypedDicts
  jobs/
    download.py      gamdl + yt-dlp, the bulk of the logic
    analyze.py       analyse an already-local file
    apple_upgrade.py swap a YouTube/SoundCloud file for its Apple version (#1053)
    cover_art.py     extract embedded art (track); the album job asks the app
                     to match it against the Discogs cover (#494)
    duration.py      fix a wrong duration
```

## The loop

`main()` is deliberately thin — startup probe, then `while True: run_once()`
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
that names `local_audio_url` but no remote URL is analysed in place rather than
sent to the downloader.

Errors are caught at three levels on purpose: a bad heartbeat is logged and
ignored, a bad job is logged and skipped so one payload cannot stop the worker,
and a connection error backs off 5s while anything else backs off 1s.

## Queue contract

The queue is the Redis list **`download_queue`** (underscore, not hyphen).

```bash
docker compose exec redis redis-cli LLEN download_queue
docker compose logs -f download-worker
```

## Downloading

`download.py` tries gamdl for Apple Music and yt-dlp for everything else.
yt-dlp runs a four-strategy ladder — android, iOS, web, then default extraction
— and a strategy that exits 0 without producing a file is treated as a failure
so the ladder continues.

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

Analysis is not run inline. After the file is moved and `local_audio_url` is
written, `enqueue_analyze_job` (`redis_utils.py`) pushes an `analyze-local` job
on `download_queue`, so an Essentia failure is captured and marks _that_ job
failed. The download job still completes with `analysis_status: 'queued'` and
`analysis_job_id`; if the enqueue itself fails it is sent to Sentry and the job
completes with `analysis_status: 'failed'` and `analysis_error`.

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
internal-only sidecar), so the worker reports the session itself: `session_state` runs
at startup and every `WRAPPER_CHECK_INTERVAL` (120 s) from `run_once`, and
`write_wrapper_status` stores `{state, checked_at}` under the Redis key `wrapper:session`
(`signed_in`, `signed_out`, `unreachable`). The app reads it for the System page and
`GET /api/health/wrapper`. An install with no wrapper never writes the key, so nothing
shows. Keep the key in step with `wrapperSessionService.ts`.

**Provider registry (#1676).** The worker is two built-in download providers, `apple-music`
and `yt-dlp`, and `providers.py` sends each one's manifest and health to `PUT
/api/providers/{id}` every 30 s from a daemon thread (a download blocks the main loop for
minutes, and the app calls a provider down after 90 s of silence). The wrapper session is the
`apple-music` provider's `session` check; a lost session makes it `degraded` (downloads still
arrive, as AAC), never `down`. `main.probe_wrapper` feeds it through `record_wrapper_session`.
**Keep writing the `wrapper:session` key** too: an older app reads it and ignores providers, and
the new app falls back to it when no `session` check has arrived. Heartbeats are best-effort and
log a warning on failure; an app without the route (older release) simply never lists the worker.

**Provider queues (#1677).** The app routes a download to `download_queue:<provider>` when a
provider that is claiming accepts one of the track's links (apple music first, then YouTube, then
SoundCloud; a failure moves to the next link). `provider_jobs.py` asks for those through
`POST /api/providers/{id}/jobs/next?wait=0` each pass of `run_once`, before the `BRPOP`, so the
loop takes a job from each provider's queue and otherwise waits on `download_queue` for 2 s. A
claim is a **lease** (90 s): `LeaseKeeper` renews it from a thread with `progress` calls while
gamdl or yt-dlp blocks the loop, and a worker that dies stops renewing, so the app's reaper puts
the job back (3 attempts). The worker downloads into `/app/audio/.incoming/<provider>/<job
output dir>/` and reports the files in `POST /api/provider-jobs/{id}/result`; **the app** then
validates, places and attaches them, queues analysis and records the job and its outcome. The
worker does not `PATCH` the track, move into the library, enqueue analysis or call `/outcome` for
these jobs. A 409 on progress or result means the lease was lost: log it and move on. The old
`BRPOP` path (`download_audio`, `apple-upgrade`, the media jobs) is unchanged, and still serves
anything the previous release queued and any app that has no provider routes. The app only routes
to a provider that has asked for a job recently, so a worker from before this change is never
sent one. Per-library settings arrive as the job's `options`, under the job field names
`download_with_gamdl` already reads; `APPLE_MUSIC_SETTINGS` in `providers.py` is their schema.

## Apple upgrade (#1053)

`apple-upgrade` jobs carry only `apple_music_url` and the `local_audio_url` being
replaced. `upgrade_to_apple` downloads into a scratch directory of its own,
probes the result (`probe_audio_file`), publishes it as `<track_id>-apple.<ext>`
beside the old file, and only then PATCHes the track (`local_audio_url`,
`audio_source: apple_music`). The old file is deleted after the app accepted the
swap; a failure before that removes what the job wrote and leaves the track
untouched, with the error on the job ("The existing file was kept."). A new
`analyze-local` job is queued for the new file. Tests use a fake download only.

## Talking to the app

Every call to the app uses the shared `GroovenetClient` from `app_api.py`
and sends `X-Groovenet-Client: worker`, so the analytics events it causes count as pipeline work, not
as someone using the web app. When a download job ends, `report_job_outcome`
POSTs `/api/jobs/{job_id}/outcome` with no body — the app reads the outcome from
the job's Redis record, so it must be called after `update_job_status` writes the
terminal status. Best-effort: a failed report is logged, never fails the job.

## Tests

```bash
uv run --group dev pytest                     # ~370 tests
uv run --group dev pytest --cov=worker --cov-report=term-missing
```

Coverage sits at ~96%. `tests/conftest.py` provides a `fake_redis` fixture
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

`usage.record_call` runs once per outside call: each yt-dlp invocation
(`provider=youtube|soundcloud`), each gamdl run (`apple_music`) and the Essentia
request (`essentia`, tagged `internal`), all `op` `download` or `analyze`. It
prints one `evt: "outbound"` JSON line (same labels as the app's `outboundFetch`,
plus `bytes` for downloads) and bumps an in-memory counter per
`(hour, provider, op, source, outcome)`. `run_once` calls `maybe_flush` and the
counters go to `POST /api/telemetry/usage` through `GroovenetClient.post_usage`
at most every 60 s, and on shutdown. A failed POST drops the batch with a warning,
never retries (the server adds to its rows) and never fails a job. A rate limit
shows only in stderr or the error text, so `stderr_outcome` and `error_outcome`
match it there.
