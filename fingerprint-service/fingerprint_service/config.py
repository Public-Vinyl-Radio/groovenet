import logging
import os

import redis

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

# Live audio gets its own list. download_queue carries multi-minute downloads
# and would head-of-line block 15-second windows behind them (#276).
QUEUE_KEY = os.getenv("FINGERPRINT_QUEUE_KEY", "fingerprint_queue")

# Reference-library indexing (#277) gets a third list rather than sharing either
# of the others. A full library pass is long work by the same argument that kept
# live chunks off download_queue, and keeping it separate lets the loop BRPOP
# both keys with QUEUE_KEY first: Redis returns the earliest non-empty key in
# argument order, so a live window preempts between two reference tracks instead
# of waiting out the whole pass.
INDEX_QUEUE_KEY = os.getenv("FINGERPRINT_INDEX_QUEUE_KEY", "fingerprint_index_queue")

# Whole set recordings (#282). A three-hour set is minutes of decode, and
# preemption between jobs cannot help a live window that arrives during one —
# so this list is popped by a second worker, never alongside the live queue.
SET_QUEUE_KEY = os.getenv("FINGERPRINT_SET_QUEUE_KEY", "fingerprint_set_queue")

#: Every list this service knows how to handle, in priority order.
KNOWN_QUEUES = (QUEUE_KEY, INDEX_QUEUE_KEY, SET_QUEUE_KEY)

#: What a worker pops when FINGERPRINT_QUEUES is unset: everything but sets,
#: which is exactly what the single worker did before #282.
DEFAULT_QUEUES = (QUEUE_KEY, INDEX_QUEUE_KEY)


def resolve_queues(raw: str | None = None) -> tuple[str, ...]:
    """Validate FINGERPRINT_QUEUES, returned in priority order.

    The order is ours, not the env's: BRPOP serves keys in argument order, and
    a worker configured `index,live` would quietly starve live windows behind
    a library pass. Unknown names fail at import for the same reason as the
    sample rate — a typo would otherwise pop nothing, forever, while healthy.
    """
    value = os.getenv("FINGERPRINT_QUEUES") if raw is None else raw
    queues = {name.strip() for name in (value or "").split(",") if name.strip()}
    if not queues:
        return DEFAULT_QUEUES
    unknown = sorted(queues - set(KNOWN_QUEUES))
    if unknown:
        raise ValueError(f"FINGERPRINT_QUEUES has unknown queue(s) {unknown}; expected any of {KNOWN_QUEUES}")
    return tuple(name for name in KNOWN_QUEUES if name in queues)


QUEUES = resolve_queues()

# Drain the queues and exit 0 once they are empty, instead of blocking forever.
# For the set worker, which runs on demand (#1481): `docker compose run --rm`.
EXIT_WHEN_IDLE = os.getenv("FINGERPRINT_EXIT_WHEN_IDLE", "").strip().lower() in ("1", "true", "yes", "on")

BRPOP_TIMEOUT = int(os.getenv("FINGERPRINT_BRPOP_TIMEOUT", "5"))

# redis-py 8 applies a 5s socket read timeout by default. Left alone that is
# exactly BRPOP_TIMEOUT, so on every idle cycle the socket read times out racing
# the server-side brpop timeout and the loop takes a TimeoutError instead of an
# empty result. Give the socket room to outlive the block it is waiting on.
SOCKET_TIMEOUT = BRPOP_TIMEOUT + 5

redis_conn = redis.from_url(
    os.getenv("REDIS_URL", "redis://localhost:6379"),
    socket_timeout=SOCKET_TIMEOUT,
)

# One key per worker. Two workers sharing it would each vouch for the other: a
# dead live worker stays "healthy" for as long as the set worker is alive. The
# second compose service overrides this.
HEARTBEAT_KEY = os.getenv("FINGERPRINT_HEARTBEAT_KEY", "fingerprint:heartbeat")
HEARTBEAT_TTL = int(os.getenv("FINGERPRINT_HEARTBEAT_TTL", "30"))

#: How often the heartbeat is refreshed from a background thread while a job
#: runs. The loop only refreshes between jobs, and a set decode or a long
#: reference track outlasts the TTL — the container would go unhealthy while
#: doing exactly what it is for. Three beats per TTL tolerates one slow write.
HEARTBEAT_INTERVAL = HEARTBEAT_TTL / 3

# The app has to know which engine and version it is resolving `--missing`
# against, and those values live on the matcher class here. Rather than copy
# them into the app's env — where a bump could silently miss one and index half
# the library under the wrong identity — the worker publishes them next to its
# heartbeat and the app reads them back. Same TTL, refreshed on the same cycle,
# so "engine unknown" and "worker down" are the same condition.
ENGINE_KEY = os.getenv("FINGERPRINT_ENGINE_KEY", "fingerprint:engine")

APP_URL = os.getenv("APP_URL", "http://app:3000")
RESULT_TIMEOUT = int(os.getenv("FINGERPRINT_RESULT_TIMEOUT", "30"))

# Mounted directly into this container, unlike essentia-api, so jobs carry a
# path rather than a URL and nothing has to be re-served over HTTP (#269).
AUDIO_INGEST_DIR = os.getenv("AUDIO_INGEST_DIR", "/app/audio-ingest")

# The reference library — `tracks.local_audio_url` is a filename inside it. A
# second direct mount for the same reason as the first: the indexer needs whole
# tracks, and re-serving 30 GB over HTTP to fingerprint it would be absurd.
AUDIO_DIR = os.getenv("AUDIO_DIR", "/app/audio")

#: Progress counters for one indexing run live under this prefix, written by
#: this service and read back by the app (#277). Redis rather than Postgres
#: because they are transient and updated once per track.
INDEX_RUN_KEY_PREFIX = os.getenv("FINGERPRINT_INDEX_RUN_PREFIX", "fpindex:run:")

#: How long a finished run's counters stick around for the CLI to read.
INDEX_RUN_TTL = int(os.getenv("FINGERPRINT_INDEX_RUN_TTL", "86400"))

#: Streaming read size when hashing reference audio. Tracks run to tens of MB;
#: reading one whole into memory to sha256 it would be pointless.
HASH_CHUNK_SIZE = int(os.getenv("FINGERPRINT_HASH_CHUNK_SIZE", str(1024 * 1024)))

MATCHER_NAME = os.getenv("FINGERPRINT_MATCHER", "chromaprint")

#: Bit error rate above which a candidate is discarded (#278). Measured on the
#: #271 corpus: true matches run 0.02–0.25 and the lowest false candidate sits
#: at 0.298, so this has margin on both sides and produced zero false positives
#: over 788 held-out queries. Raise it and you buy recall with false plays —
#: #279 counts a single detection as a play, with nothing to corroborate it.
MAX_BIT_ERROR_RATE = float(os.getenv("FINGERPRINT_MAX_BER", "0.25"))

#: Below this fraction of distinct fingerprint values, a query window is
#: refused before it is ever searched (#306). Chromaprint values repeat when
#: the input has almost no spectral movement, so silence measures 0.01-0.03
#: and real music 0.98-1.00 — a gap two orders of magnitude wide that no BER
#: threshold can substitute for, because two silences verify as a true BER of
#: 0.0. Reference tracks are full-side rips and legitimately contain silent
#: gaps, so this is checked on the query side, not the index side. 0 restores
#: the old behaviour.
MIN_FINGERPRINT_VARIETY = float(os.getenv("FINGERPRINT_MIN_VARIETY", "0.20"))


def resolve_min_level(raw: str | None = None) -> float | None:
    """FINGERPRINT_MIN_LEVEL_DBFS, or None when the gate is off.

    Off unless set. The variety check above refuses *digital* silence, whose
    fingerprint barely varies. An idle analog chain is not silent: its hiss
    and hum fingerprint as random, pass that check, and have matched a quiet
    stretch of a reference track at 0.876 — twice, at the same spot. Loudness
    is what tells them apart, but the right floor depends on the listener's
    noise floor and the quietest records played, so it is read from real
    `level_dbfs` values before it is set.
    """
    value = os.getenv("FINGERPRINT_MIN_LEVEL_DBFS") if raw is None else raw
    if value is None or not value.strip():
        return None
    try:
        return float(value)
    except ValueError:
        raise ValueError(f"FINGERPRINT_MIN_LEVEL_DBFS must be a number of dBFS, got {value!r}") from None


MIN_LEVEL_DBFS = resolve_min_level()

#: The `fingerprint_version` every stored blob is written under.
#:
#: Deliberately **not** libchromaprint's version. The library's version changes
#: with packaging; the fingerprint does not. Verified: 1.5.1 (Debian, in the
#: image) and 1.6.1 (Homebrew, on a dev Mac) produce byte-identical output for
#: the same PCM. Keying on it would mean a base-image bump silently invalidated
#: the whole index — the matcher would look for a version nothing was indexed
#: under and match *nothing at all* until a full re-index finished.
#:
#: This names our own recipe instead: chromaprint's default algorithm, raw
#: 32-bit values, little-endian. Bump it when that recipe changes, which is the
#: one case where the stored bytes really are incompatible.
FINGERPRINT_VERSION = os.getenv("FINGERPRINT_VERSION", "1")

#: How often the in-memory reference index is rebuilt from the app. Library
#: indexing (#277) runs on its own schedule, and a service that only ever saw
#: the tracks present at boot would quietly never match anything added since.
INDEX_REFRESH_SECONDS = int(os.getenv("FINGERPRINT_INDEX_REFRESH_SECONDS", "900"))

#: How soon a *failed* index load is retried (#315). A worker that starts
#: before the app is reachable otherwise matches nothing for a whole refresh
#: interval — observed on a dev stack, where both came up together.
INDEX_RETRY_SECONDS = int(os.getenv("FINGERPRINT_INDEX_RETRY_SECONDS", "30"))

#: Page size when fetching reference fingerprints. The whole library is ~30 MB
#: of blobs; asking for it in one response would be a needlessly large request.
INDEX_PAGE_SIZE = int(os.getenv("FINGERPRINT_INDEX_PAGE_SIZE", "500"))

FFMPEG_TIMEOUT = int(os.getenv("FINGERPRINT_FFMPEG_TIMEOUT", "60"))

#: Where whole set recordings live (#282), mounted into the set worker only. A
#: volume of their own: the ingest volume is swept of anything without an
#: `audio_ingests` row, and the reference library is not the place for them.
SET_RECORDINGS_DIR = os.getenv("SET_RECORDINGS_DIR", "/app/set-recordings")

#: Window and step for set derivation, in seconds — #271's settings. The job
#: may override both.
SET_WINDOW_SECONDS = float(os.getenv("FINGERPRINT_SET_WINDOW_SECONDS", "15"))
SET_STEP_SECONDS = float(os.getenv("FINGERPRINT_SET_STEP_SECONDS", "15"))

#: A whole-set decode, not a 15 s chunk. #271's 3h04m recording decoded in
#: ~9 s on a laptop; this is the ceiling for a slow box and a long night.
SET_DECODE_TIMEOUT = int(os.getenv("FINGERPRINT_SET_DECODE_TIMEOUT", "1800"))

#: Read size when streaming a set's PCM out of ffmpeg — about 12 s of audio at
#: 22050 Hz. Small enough to bound memory, large enough not to matter.
PCM_CHUNK_BYTES = int(os.getenv("FINGERPRINT_PCM_CHUNK_BYTES", str(512 * 1024)))

#: Chromaprint resamples internally, so anything above 22050 Hz only costs
#: decode time. 44100 stays available for engines that want the full band.
SUPPORTED_SAMPLE_RATES = (22050, 44100)


def resolve_sample_rate(raw: str | None = None) -> int:
    """Validate the configured decode rate, failing loudly on a bad value.

    Called at import so a typo in the env crashes the container with a legible
    message instead of failing every job identically for the lifetime of the
    deployment.
    """
    value = os.getenv("FINGERPRINT_SAMPLE_RATE", "22050") if raw is None else raw
    try:
        rate = int(value)
    except (TypeError, ValueError):
        raise ValueError(f"FINGERPRINT_SAMPLE_RATE must be an integer, got {value!r}") from None
    if rate not in SUPPORTED_SAMPLE_RATES:
        raise ValueError(f"FINGERPRINT_SAMPLE_RATE must be one of {SUPPORTED_SAMPLE_RATES}, got {rate}")
    return rate


SAMPLE_RATE = resolve_sample_rate()
