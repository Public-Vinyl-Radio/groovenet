# fingerprint-service

Pops audio chunks off Redis, decodes them to mono PCM, asks a
`FingerprintMatcher` what they sound like, and reports the answer back through
the app's REST API. No HTTP server of its own and **no published port** —
liveness is a Redis heartbeat key that the container HEALTHCHECK reads.

It also builds the index those queries run against. **Reference-library
indexing (#277)** pops a second queue, fingerprints whole tracks from the audio
volume and persists them to `track_fingerprints` — the offline counterpart to
live ingest, through the same `FingerprintMatcher`.

The same image runs twice. `fingerprint-service` takes live windows and
indexing; `fingerprint-set-worker` takes whole set recordings (#282), so a
three-hour decode never delays a live window. `FINGERPRINT_QUEUES` is the only
difference between them — see [Workers](#workers).

Part of the automatic vinyl play tracking epic (#281). The matcher is
**Chromaprint** (#278), searched two-stage against an index held in memory.

Python 3.12+, managed with `uv`.

## Layout

```
fingerprint_service/
  main.py          loop, dispatch, heartbeat, engine identity, startup probe
  config.py        logger, redis_conn, queue/heartbeat keys, sample rate
  healthcheck.py   `python -m fingerprint_service.healthcheck` for HEALTHCHECK
  audio.py         ffmpeg decode to mono 16-bit PCM, truncation guard
  matcher.py       FingerprintMatcher protocol + Stub/Chromaprint + registry
  chromaprint_engine.py  raw 32-bit fingerprints from in-memory PCM
  reference_index.py     the two-stage search
  reference_loader.py    rebuilds the index from the app's REST API
  indexer.py       reference-library indexing: hash, decide, fingerprint
  sets.py          set derivation: stream a recording, match every window
  runs.py          per-run progress counters in Redis
  app_api.py       shared GroovenetClient / requests.Session
  results.py       POSTs the ingest callback and reference fingerprints
  observability.py one JSON line per stage of a live window (#280)
  types.py         Ingest*/Index*/MatchCandidate TypedDicts
```

## The loop

`main()` is deliberately thin — startup probe, build the matcher, then
`while True: run_once(matcher)`. Everything else is a named function you can
call directly in a test:

|                        |                                                           |
| ---------------------- | --------------------------------------------------------- |
| `parse_job`            | JSON → validated `IngestJob`, or `InvalidJob`             |
| `resolve_ingest_path`  | job path → absolute, confined to the ingest volume        |
| `verify_redis`         | startup probe, returns bool                               |
| `write_heartbeat`      | liveness key; failure is logged, never fatal              |
| `handle_job`           | decode → match → build the result                         |
| `process_job`          | parse one payload, run it, report the outcome             |
| `publish_engine`       | advertise this worker's engine and version                |
| `process_index_job`    | fingerprint one reference track, count the outcome        |
| `process_set_job`      | match every window of a set recording, report them (#282) |
| `heartbeat_while_busy` | keeps the heartbeat fresh from a thread during a job      |
| `run_once`             | one pass of the loop, across this worker's queues         |

Errors are caught at the same three levels as `download-worker`: a bad heartbeat
is logged and ignored, a bad job is logged and skipped so one payload cannot
stop the service, and a connection error backs off 5s while anything else backs
off 1s.

The split that matters is **skipped vs. reported**. A payload too malformed to
name an ingest is only logged — there is no row to report it against. Anything
that names an ingest reports a terminal state even when it fails, because the
app holds the raw file until it gets one (#276).

## Workers

`FINGERPRINT_QUEUES` names the lists one process pops, and is validated at
import: an unknown name crashes the container rather than popping nothing
forever while reporting healthy.

| service                  | `FINGERPRINT_QUEUES`                                      | heartbeat key               |
| ------------------------ | --------------------------------------------------------- | --------------------------- |
| `fingerprint-service`    | `fingerprint_queue,fingerprint_index_queue` (the default) | `fingerprint:heartbeat`     |
| `fingerprint-set-worker` | `fingerprint_set_queue`                                   | `fingerprint:heartbeat:set` |

**`fingerprint-set-worker` runs on demand (#1481).** Sets are derived about
once a month, so it lives in its own `sets` compose profile, outside
`fingerprint` and `all`, with `restart: "no"` and `FINGERPRINT_EXIT_WHEN_IDLE=1`:
it drains `fingerprint_set_queue` and exits 0 on the first empty pass (at most
one `FINGERPRINT_BRPOP_TIMEOUT` after the last job). Start it with
`just sets-worker` (this stack) or `just sets-worker-prod` (prod host, over SSH;
not a deploy). The heartbeat is refreshed from a thread while a set decodes, so
a long job never reads as a dead worker. `deploy-prod.sh` removes the old
always-on `groovenet_fingerprint_set_worker` container.

**Priority is ours, not the env's.** Whatever order the variable lists, the
queues are popped live → index → set. `index,live` would otherwise starve live
windows behind a library pass.

**Why a second process, not a third queue on the first.** Preemption only
happens _between_ jobs. It is enough for indexing — one job per track, seconds
each — but a set is one job lasting minutes, and a live window that arrives
during it would wait for the whole thing.

**One heartbeat key per worker.** Shared, each worker would vouch for the
other: a dead live worker would stay healthy for as long as the set worker ran.

**Only the indexing worker advertises the engine.** The app reads
`fingerprint:engine` to decide whether indexing can run at all; a set-only
worker vouching for it would let index jobs queue with nothing to take them.

**A job keeps the heartbeat alive.** The loop beats only between jobs, so every
job runs inside `heartbeat_while_busy`, which refreshes the key from a thread
every `HEARTBEAT_TTL / 3` seconds and is joined before the next job. Without it
a set decode — or a long reference track — marks the container unhealthy while
it is doing exactly its job.

Each process holds its own copy of the reference index in memory — ~165 MiB
for the full library since #315, so the second worker is cheap to keep running.

## Queue contract

The live worker pops two lists in **one** `BRPOP fingerprint_queue
fingerprint_index_queue`. Redis returns the earliest non-empty key in argument
order, so live windows win every iteration and an index pass is preempted
between reference tracks rather than blocking for its whole duration.

### `fingerprint_queue` — live windows

Deliberately not `download_queue`, where multi-minute downloads would
head-of-line block a 15 second window.

```json
{
  "ingest_id": "uuid",
  "source_id": "living-room-vinyl",
  "session_id": "uuid-or-null",
  "sequence": 42,
  "captured_at": "2026-09-20T18:42:10Z",
  "file_path": "2026-09-20/chunk-42.wav",
  "duration_seconds": 15.02,
  "sample_rate": 44100,
  "channels": 1,
  "codec": "pcm_s16le",
  "enqueued_at": "2026-09-20T18:42:11.204Z"
}
```

`ingest_id`, `source_id` and `file_path` are required; `enqueued_at` is only
used to log how long the job waited (#280); the rest is whatever the
ingest route's ffprobe pass learned (#275). `file_path` is relative to
`AUDIO_INGEST_DIR` — absolute paths work too, but anything resolving outside the
volume is refused.

### `fingerprint_index_queue` — reference tracks (#277)

One job per track, enqueued by the app when the CLI starts a run.

```json
{
  "run_id": "uuid",
  "track_id": "1234-5",
  "friend_id": 1,
  "file_path": "Artist - Title.m4a",
  "fingerprint_type": "chromaprint",
  "fingerprint_version": "1",
  "stored_audio_sha256": "e3b0c442… or null",
  "stored_audio_size_bytes": 41234567,
  "stored_audio_mtime_ms": 1790000000123,
  "force": false
}
```

`file_path` is `tracks.local_audio_url`, relative to `AUDIO_DIR` and confined to
it by the same rule as the ingest volume.

`stored_audio_sha256` is the load-bearing field: it is what the app already
holds for this track **under this engine and version**, so the worker can decide
skip-or-regenerate from the file in front of it without a round trip per track.
That is what makes a second run free — it queues the same jobs and every one of
them skips.

### `fingerprint_set_queue` — set recordings (#282)

Popped only by `fingerprint-set-worker`. One job per recording:

```json
{
  "derivation_id": "uuid",
  "file_path": "2026-08-15/inner-signals.mp3",
  "window_seconds": 15,
  "step_seconds": 15
}
```

`derivation_id` and `file_path` are required. `file_path` is relative to
`SET_RECORDINGS_DIR` and confined to it like the other volumes; window and step
default to #271's 15 s / 15 s.

```bash
docker compose exec redis redis-cli LLEN fingerprint_queue
docker compose exec redis redis-cli LLEN fingerprint_index_queue
docker compose exec redis redis-cli LLEN fingerprint_set_queue
docker compose exec redis redis-cli HGETALL fpindex:run:<run_id>
docker compose logs -f fingerprint-service
```

## Claiming

Before doing the work, the service POSTs `{APP_URL}/api/audio/ingest/{id}/claim`
to move the ingest from `received` to `processing` (#276). That is the only
reason the state exists: without it, a chunk nothing ever collected looks
exactly like one a worker took and died on, and the app's reaper cannot tell
"restart the worker" from "the worker is crashing on this audio".

Best-effort on purpose. A failed claim is logged and the work proceeds —
refusing to process audio already in hand because the app was briefly
unreachable would be the worse trade.

## Result contract

`POST {APP_URL}/api/audio/ingest/{ingest_id}/result`, one call per chunk:

```json
{
  "ingest_id": "uuid",
  "source_id": "living-room-vinyl",
  "session_id": null,
  "sequence": 42,
  "status": "processed",
  "error": null,
  "error_stage": null,
  "window_start_at": "2026-09-20T18:42:10Z",
  "duration_seconds": 15.02,
  "sample_rate": 22050,
  "fingerprint_type": "stub",
  "fingerprint_version": "0",
  "candidates": []
}
```

`candidates` is a list that only ever holds zero or one entry. It stays
list-shaped so overlapping-track detection could be picked up later without a
signature change (#278) — nothing is built for that case.

**An empty `candidates` is a success, not a failure.** A no-match window is
recorded, because a gap in matches is how #279 finds the boundary between one
play and the next. `status: "failed"` means the chunk could not be processed at
all, and `error_stage` says where: `resolve`, `decode` or `match`.

All app requests use the hand-written `GroovenetClient` shared with
`download-worker`, including reference-index reads. `app_api.py` reuses its
Session and sends `X-Groovenet-Client: worker` (the app's pipeline identity).
The client raises on non-2xx responses; this service keeps the existing
best-effort claims, result-report errors and index-refresh retry policy.
`FINGERPRINT_RESULT_TIMEOUT` still controls all these requests (default 30s).
The Docker build uses the repository root to copy the client's path dependency.

## Logging a live window (#280)

Every live window writes exactly two JSON lines on the `fingerprint_service.events`
logger — `ingest.picked_up` (with `queue_wait_ms`), then `ingest.processed` or
`ingest.failed` (with `decode_ms`, `match_ms`, `processing_ms`, the top
candidate and `stage` on failure) — plus `ingest.report_failed` if the callback
does not land, and `ingest.skipped` for a payload too broken to name an ingest.
The app writes the same shape keyed on the same `ingest_id`, so

```bash
docker compose logs app fingerprint-service | grep <ingest_id>
```

follows one chunk end to end. The events logger does not propagate to the root
handler, so each line is a bare JSON object with no timestamp prefix.

`observability.log_event` takes an **allowlist** of fields (`ALLOWED_FIELDS`)
and drops anything else, and anything that is not a scalar — so PCM, a job
payload or a response body cannot reach a line by accident. Free text is
truncated and scrubbed of credential shapes (bearer tokens, `token=`, URL
userinfo). Add a field to the allowlist rather than widening that rule. The job
payload is deliberately never logged; `run_once` names only the queue.

## Set derivation (#282)

The offline sibling of live ingest: the same index and matcher, a whole
recording instead of a 15 s chunk. `sets.derive` does three things, none of
them holding the recording in memory:

1. **Stream the decode.** `stream_pcm` reads ffmpeg's stdout in
   `FINGERPRINT_PCM_CHUNK_BYTES` pieces. A three-hour set is ~490 MB of PCM;
   streamed, the job's peak is within a few MB of the idle worker. stderr goes
   to a temp file (a full pipe would stall ffmpeg), and the timeout is a timer
   that kills the process, since a blocked read never gets to check a clock.
2. **Fingerprint once.** `fingerprint_stream` feeds Chromaprint chunk by chunk
   — byte-identical to feeding it whole.
3. **Slice and match.** `ChromaprintMatcher.match_recording` cuts windows from
   the finished fingerprint and searches each. Slicing also skips Chromaprint's
   ~2.6 s lead-in, which a freshly fingerprinted window would lose.

On the #271 recording (3h04m) against the full library of 3,911 tracks, in the
container: **22-26 s end to end** (decode + fingerprint ~17 s, matching ~9 s),
**724 of 737 windows matched**, identical window-for-window to fingerprinting
the whole decode in one shot.

A decode that dies halfway fails the whole set rather than returning the
windows it managed — half a set would read as a short night.

**No grouping here.** The result is raw per-window matches; the app groups them
into plays with the same code as #279 and diffs against the planned playlist.

### Result contract

`POST {APP_URL}/api/set-derivations/{derivation_id}/result`, once per job:

```json
{
  "derivation_id": "uuid",
  "status": "processed",
  "error": null,
  "fingerprint_type": "chromaprint",
  "fingerprint_version": "1",
  "sample_rate": 22050,
  "duration_seconds": 11044.0,
  "window_seconds": 15.0,
  "step_seconds": 15.0,
  "windows": [
    {
      "start_seconds": 15.11,
      "duration_seconds": 14.98,
      "candidates": [
        { "track_id": "1234-A1", "friend_id": 1, "confidence": 0.91, "offset_seconds": 14.36 }
      ]
    }
  ]
}
```

Before the work, a best-effort `POST .../claim`, as for ingest. An empty
`candidates` is an unidentified window, not a failure. `status: "failed"` means
the recording could not be decoded or fingerprinted at all.

## Indexing contract

`POST {APP_URL}/api/fingerprints`, one call per newly generated fingerprint:

```json
{
  "track_id": "1234-5",
  "friend_id": 1,
  "fingerprint_type": "stub",
  "fingerprint_version": "0",
  "fingerprint_data": null,
  "audio_sha256": "e3b0c442…",
  "audio_duration_seconds": 212.5
}
```

`audio_size_bytes` and `audio_mtime_ms` describe the file fingerprinted (#303).

`fingerprint_data` is base64 because JSON has no bytes, and `null` when the
engine stores no payload — which is what the stub does, honestly, rather than
inventing bytes #278 could mistake for a real fingerprint. The route upserts on
(track_id, friend_id, fingerprint_type, fingerprint_version), so re-running an
index can never duplicate a row.

**Order of operations is stat, then hash, then decide, then decode** (#303).
A file whose size and mtime match `stored_audio_size_bytes` /
`stored_audio_mtime_ms` is skipped without being read. Otherwise it is hashed:
sha256 over a 40 MB file is milliseconds, a decode is seconds. Same hash means
the fingerprint is still right; different means replaced audio, re-fingerprinted.

The stat step is what makes it affordable to re-check the _whole_ index for
replaced audio — the app's hourly `changed` pass. Hashing every file would read
the entire library (~150 GB) each time; statting it is a directory walk.

When the bytes are unchanged but the size or mtime moved — a touch, a copy — or
was never recorded (rows from before #303), the worker records the new values
with `PATCH /api/fingerprints` so the next check is a stat again. That call is
guarded on the stored hash and never touches the fingerprint; losing it costs
one hash next time. Consequence worth knowing: **the first `changed` pass after
deploying #303 hashes every indexed file once**, to record their stats.

Stats are milliseconds, not the nanoseconds `stat` gives: ns since the epoch is
~1.8e18, past what a JSON number carries exactly into the app.

Progress is counted in Redis, not reported over HTTP: `runs.record_outcome`
bumps `indexed` / `skipped` / `failed` on `fpindex:run:{run_id}` and appends the
last 50 failure messages, and the app reads the hash back for the CLI. A track
that was generated but could not be persisted counts as **failed**, not indexed
— counting it as a success would store a hash the next run skips on, for a row
that does not exist.

The fourth counter, `unindexable`, is seeded by the app and never touched here.
A track with no `local_audio_url` has no file to fingerprint and never reaches
the queue — it is reported because "how much of the library can be recognised at
all" is the question the first run exists to answer.

## Engine identity

The app resolves `--missing` against a specific (`fingerprint_type`,
`fingerprint_version`), and those values live on the matcher class _here_. So
this service advertises them:

```
HSET fingerprint:engine fingerprint_type stub fingerprint_version 0
EXPIRE fingerprint:engine 30
```

Written on the heartbeat cycle with the heartbeat's TTL, and only by a worker
that pops the index queue. A stopped worker stops advertising, and the app
answers `503 no fingerprint engine registered` rather than indexing under a
stale identity. The alternative — a copy of these values
in the app's env — is precisely how half a library ends up indexed under a
version nothing will ever query.

## Normalization

`decode_to_pcm` shells out to ffmpeg for mono signed 16-bit little-endian PCM at
22050 or 44100 Hz, on stdout. Nothing is written to disk: the ingest volume
already holds the original until the app sweeps it (#269), and a normalized copy
would be one more thing to clean up.

22050 is the default. Chromaprint resamples to 11025 internally, so a higher
rate only costs decode time.

The truncation guard is the part worth knowing about. When a job declares a
`duration_seconds`, a decode that comes back more than 10% shorter is rejected
as a partial write rather than passed on — a half-written file otherwise
produces a confident answer about the wrong few seconds.

## The matcher

Chromaprint, via `pyacoustid`'s ctypes binding — but reaching past its public
API, which returns the compressed base64 form meant for the AcoustID web
service. We need the **raw 32-bit values**: the index is built on their top
bits and verification is a bit error rate over the full 32.

Nothing is written to disk and nothing is shelled out to. `decode_to_pcm`
already put the samples in memory, and at a 12 ms/window budget a subprocess per
window would cost more than the search it feeds.

### The search, and why it is shaped this way

1. **Candidate generation** — an inverted index over the top 28 bits of each
   value (the low four are where cartridge and room noise lands), split into
   **two 14-bit halves indexed separately**. Each hit votes for a
   `(track, alignment)` pair, so stage 1 hands stage 2 the offset it needs.
2. **Verification** — exact 32-bit bit error rate against the top 10 candidates
   at the proposed alignment, and only where the window and the reference
   overlap by at least **40 values (~5 s)**.

Both of those details were measured on the #271 corpus — 41 tracks, a 3-hour
vinyl set, 736 windows, 788 held-out negative queries:

| stage 1 keying      | verify overlap | recall    | false positives |
| ------------------- | -------------- | --------- | --------------- |
| one 28-bit key      | >= 1.0 s       | 90.9%     | 0 / 788         |
| two 14-bit keys     | >= 1.0 s       | 97.8%     | 4 / 788         |
| **two 14-bit keys** | **>= 5.0 s**   | **97.4%** | **0 / 788**     |

**Do not "simplify" the key back to one.** It looks safe and quietly loses a
seventh of the set. At a bit error rate of 0.23 — a real match buried under a
crossfade — about 7 of 32 bits differ, so the odds all 28 top bits survive are
~0.1%: the window generates _no postings at all_ and the track is never even a
candidate. That is how a track playing for three minutes went missing. Splitting
the key lets a value with one damaged half match on the other.

The overlap floor pays for it. More candidates means more chances for a few
values to line up by luck; without the floor that cost four false positives.
`tests/test_reference_index.py` pins both with a measured regression test.

### The silence gate

A query is refused before it ever reaches the search if it has too little
spectral variety — `RawFingerprint.variety`, the fraction of its values that
are distinct (#306). Chromaprint describes how the spectrum _moves_; a 15s
silent window fingerprints to one to three distinct values out of roughly a
hundred, while real music gives 98-100. Two silences are therefore not merely
similar, they are identical — a true bit error rate of 0.0 that no BER
threshold can tell apart from a real match, and raising `FINGERPRINT_MAX_BER`
only makes it worse by rejecting real matches first.

Checked on the query side, not the index side: reference tracks are full-side
rips and legitimately contain silent gaps, and refusing to _store_ them
wouldn't stop a live silent window from matching one anyway.

`FINGERPRINT_MIN_VARIETY`, default **0.20** — silence measures 0.01-0.03 and
music 0.98-1.00, so the floor sits in a gap two orders of magnitude wide. Set
it to `0` to disable the check.

### The level floor

The variety check refuses _digital_ silence. An idle **analog** chain is not
silent: its hiss and hum fingerprint as random, sail through the variety check,
and on real use matched a quiet stretch near the end of a reference track at
0.876 — twice, days apart, at the same spot (7:08). Loudness is what separates
them, so every live window's RMS level is measured (`audio.level_dbfs`) and
reported as `level_dbfs` on the result, and the app stores it on each detection.

`FINGERPRINT_MIN_LEVEL_DBFS` refuses windows quieter than that before they are
searched — reported as processed no-match windows, like the variety check.
**Off unless set**, because the right value depends on the listener's noise
floor and the quietest records played. Read it from the Level column on
`/vinyl` (or `groovenet vinyl detections`) after an evening of playing, and set
it between the loudest silence and the quietest music.

Live windows only. Set derivation (#282) is not gated: a set recording is
matched window by window from one fingerprint, and a stretch of silence in it
is reported as an unidentified region either way.

### The threshold

`FINGERPRINT_MAX_BER`, default **0.25**. On the corpus, true matches ran
0.02–0.25 and the lowest false candidate sat at **0.298** — a clean bimodal
split with margin on both sides, and zero false positives over 788 held-out
queries. Raising it buys recall with false plays: #279 counts a single detection
as a play, with nothing to corroborate it.

### Where the index comes from

This service holds no database connection by design, so `reference_loader`
fetches the stored blobs from `GET /api/fingerprints` in pages and rebuilds a
`ReferenceIndex`. Rebuilt at startup and every `FINGERPRINT_INDEX_REFRESH_SECONDS`,
because library indexing (#277) runs on its own schedule and a service that only
saw the tracks present at boot would silently never match anything added since.

A failed refresh keeps the index it already has, and an _empty_ result never
replaces a populated index — that is far likelier to be a bad response than the
whole library being deleted. A failed load is retried after
`FINGERPRINT_INDEX_RETRY_SECONDS` (30s), not a whole interval, so a worker that
boots before the app is matching within a minute of the app coming up (#315).

### How the index is held

As **flat numpy arrays**, not Python containers (#315). The information is
small — ~7.6M 32-bit values for ~3,900 tracks — but the original dict of lists
of `(track, position)` tuples cost 70-100 bytes per 4-byte posting:

|                      | resident    | rebuild   | per window p50 / p95 |
| -------------------- | ----------- | --------- | -------------------- |
| tuples (before #315) | 1.8 GiB     | 6.2 s     | 74 / 117 ms          |
| **numpy arrays**     | **165 MiB** | **0.9 s** | **11.6 / 16.7 ms**   |

Measured against the full dev library (3,911 tracks, 15.2M postings), in the
container, and over every window of the #271 set: the two implementations
returned **identical** candidate lists and matches for all 737 windows and 300
random negatives. `reference_index.py` documents the array layout.

Two things to keep if you touch it:

- **Tie order is behaviour.** Postings within a key run in insertion order, and
  `_vote` breaks equal vote counts on first sighting — what a stable sort over
  a dict did before. Change it and the same window can name a different track
  after a rebuild. `test_a_tie_goes_to_the_track_indexed_first` pins it.
- **The loader uses `add_blob`**, not `add(RawFingerprint)`. `from_bytes`
  builds one Python int per value; for a whole library that is millions of
  short-lived objects and allocator arenas the process keeps afterwards.

## The matcher seam

```python
class FingerprintMatcher(Protocol):
    fingerprint_type: str
    fingerprint_version: str
    def index(self, audio: NormalizedAudio) -> bytes | None: ...
    def match(self, audio: NormalizedAudio) -> list[MatchCandidate]: ...
```

Both directions of one engine. `index` builds what `match` later searches, so
the index cannot be built by one implementation and queried by another.

Nothing above `matcher.py` knows which engine is in use. #278 registers
`chromaprint` in `MATCHERS` and changes the `FINGERPRINT_MATCHER` default;
library indexing (#277) reaches the same implementation through the same
interface, so the two paths cannot drift.

`StubMatcher` takes an optional list of candidates, which is how tests and local
end-to-end runs push the populated shape through the callback.

## Config

| var                                 | default                   |                                                                                                                 |
| ----------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `REDIS_URL`                         | `redis://localhost:6379`  |                                                                                                                 |
| `APP_URL`                           | `http://app:3000`         | where results are posted                                                                                        |
| `AUDIO_INGEST_DIR`                  | `/app/audio-ingest`       | shared with `app`                                                                                               |
| `AUDIO_DIR`                         | `/app/audio`              | reference library, mounted read-only                                                                            |
| `FINGERPRINT_QUEUE_KEY`             | `fingerprint_queue`       |                                                                                                                 |
| `FINGERPRINT_INDEX_QUEUE_KEY`       | `fingerprint_index_queue` | reference indexing                                                                                              |
| `FINGERPRINT_SET_QUEUE_KEY`         | `fingerprint_set_queue`   | set recordings (#282)                                                                                           |
| `SET_RECORDINGS_DIR`                | `/app/set-recordings`     | set recordings volume, read-only                                                                                |
| `FINGERPRINT_SET_WINDOW_SECONDS`    | `15`                      | default window for set derivation                                                                               |
| `FINGERPRINT_SET_STEP_SECONDS`      | `15`                      | default step for set derivation                                                                                 |
| `FINGERPRINT_SET_DECODE_TIMEOUT`    | `1800`                    | ceiling for decoding one whole set                                                                              |
| `FINGERPRINT_PCM_CHUNK_BYTES`       | `524288`                  | streaming read size for set decodes                                                                             |
| `FINGERPRINT_QUEUES`                | live + index              | comma-separated; which lists this worker pops                                                                   |
| `FINGERPRINT_HEARTBEAT_KEY`         | `fingerprint:heartbeat`   | one per worker                                                                                                  |
| `FINGERPRINT_ENGINE_KEY`            | `fingerprint:engine`      | what the app reads                                                                                              |
| `FINGERPRINT_INDEX_RUN_PREFIX`      | `fpindex:run:`            | progress counters                                                                                               |
| `FINGERPRINT_INDEX_RUN_TTL`         | `86400`                   | how long a run stays readable                                                                                   |
| `FINGERPRINT_HASH_CHUNK_SIZE`       | `1048576`                 | streaming sha256 read size                                                                                      |
| `FINGERPRINT_SAMPLE_RATE`           | `22050`                   | 22050 or 44100 only                                                                                             |
| `FINGERPRINT_MATCHER`               | `chromaprint`             | key into `MATCHERS`; `stub` matches nothing                                                                     |
| `FINGERPRINT_MAX_BER`               | `0.25`                    | above this, a candidate is discarded                                                                            |
| `FINGERPRINT_MIN_VARIETY`           | `0.20`                    | below this fraction of distinct fingerprint values, a query is refused before searching (#306); `0` disables it |
| `FINGERPRINT_MIN_LEVEL_DBFS`        | unset (off)               | live windows quieter than this many dBFS are not matched; tune from the stored `level_dbfs`                     |
| `FINGERPRINT_VERSION`               | `1`                       | the recipe blobs are stored under                                                                               |
| `FINGERPRINT_INDEX_REFRESH_SECONDS` | `900`                     | how often the index is rebuilt                                                                                  |
| `FINGERPRINT_INDEX_RETRY_SECONDS`   | `30`                      | how soon a failed index load is retried                                                                         |
| `FINGERPRINT_INDEX_PAGE_SIZE`       | `500`                     | fingerprints per request when loading                                                                           |
| `FINGERPRINT_BRPOP_TIMEOUT`         | `5`                       |                                                                                                                 |
| `FINGERPRINT_HEARTBEAT_TTL`         | `30`                      |                                                                                                                 |
| `FINGERPRINT_FFMPEG_TIMEOUT`        | `60`                      |                                                                                                                 |

An unsupported `FINGERPRINT_SAMPLE_RATE` raises at import, so the container
fails fast instead of failing every job identically forever.

## Tests

```bash
uv run --group dev pytest                                        # 404 tests
uv run --group dev pytest --cov=fingerprint_service --cov-report=term-missing
```

Coverage is 100%. `tests/conftest.py` provides a `fake_redis` fixture
(fakeredis), an `ingest_dir` and an `audio_dir` that repoint the two volumes at
`tmp_path`, `wav_file` / `reference_wav` factories that write real WAVs with the
`wave` module rather than committing binary fixtures, and `job` / `index_job`
payload factories.

`tone_pcm` caches up to 32 immutable synthetic audio clips for the test session,
keyed by duration, sample rate, seed and noise. This avoids repeating the slow
sample-generation loop while keeping the exact PCM bytes and running every
real decode/fingerprint/match assertion. Matchers and indexes remain local to
each test. Use `pytest --durations=15` to see remaining bottlenecks; CI prints
these timings after the coverage run.

Two things worth knowing when adding tests:

- `run_once` blocks for `BRPOP_TIMEOUT` on an empty queue. Monkeypatch it to a
  small **positive** float — `0` means _block forever_ in Redis, and the suite
  will hang rather than fail.
- The `TestAgainstRealFfmpeg` class skips itself when ffmpeg is missing.
  CI asserts ffmpeg is present so those tests cannot silently stop running.

## Gotchas

- `main.py` holds `redis_conn` and `AUDIO_INGEST_DIR` as module globals captured
  at import. Patch `fingerprint_service.main.*`, not the config module.
- Between jobs the heartbeat only stays fresh because `brpop` wakes every
  `BRPOP_TIMEOUT` seconds. Lengthening that timeout without raising
  `HEARTBEAT_TTL` will make the container look unhealthy. During a job,
  `heartbeat_while_busy` covers it.
- The ingest volume is mounted **directly**, unlike `essentia-api`, which cannot
  see the shared audio volume and so forces `download-worker` to convert files
  and pass an HTTP URL. Don't reintroduce that here.
- `indexer.py` captures `AUDIO_DIR` at import, same as `main.py` and
  `AUDIO_INGEST_DIR`. Patch `fingerprint_service.indexer.AUDIO_DIR` in tests.
- The reference library is mounted **read-only**. Nothing here writes to it, and
  a run that touched the audio it was meant to be reading would be a bug worth
  failing loudly on.
- Live and index share one worker and one CPU. Indexing does not need a
  concurrency limit — #271 measured 1569x realtime — but it does need to yield,
  which is why it is one job per track rather than one job per run. Sets cannot
  yield that way, which is why they get their own worker.
- Adding a worker means adding it to `SERVICES` in
  `my-collection-search/scripts/deploy-prod.sh` too, or a deploy never starts it.
- Ruff runs over this directory in pre-commit; config is the root `ruff.toml`.
- **libchromaprint is a native dependency.** `pyacoustid` imports fine without
  it and only raises when asked to fingerprint, so a missing library surfaces as
  every matcher test erroring at once rather than as an import error. The image
  installs `libchromaprint1` and asserts it at build time; on macOS use
  `brew install chromaprint` and set
  `DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib` when running tests.
- **`fingerprint_version` is deliberately not libchromaprint's version.** The
  library's version changes with packaging; the fingerprint does not — 1.5.1
  (Debian, in the image) and 1.6.1 (Homebrew, on a dev Mac) emit byte-identical
  output for the same PCM. Keying on it would mean a base-image bump silently
  invalidated the whole index: the matcher would hunt for a version nothing was
  indexed under and match _nothing at all_ until a full re-index finished.
  `FINGERPRINT_VERSION` names our own recipe instead (chromaprint's default
  algorithm, raw 32-bit values, little-endian); bump it when that changes.
- Synthetic test audio has to be _spectrally_ distinct, not just parameterised
  differently. An earlier `tone_pcm` built every track from one formula with a
  different scalar; they fingerprinted alike and produced a false match at BER
  0.21, which looked like a matcher bug and was not.
