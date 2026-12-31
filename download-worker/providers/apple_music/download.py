import asyncio
import os
import shutil
import tempfile
import time
from collections.abc import Callable, Mapping
from contextlib import AsyncExitStack
from dataclasses import dataclass
from typing import Any

from common.config import logger
from gamdl.api import (
    AppleMusicApi,
    GamdlApiResponseError,
    GamdlAuthenticationError,
    GamdlRateLimitError,
    WrapperApi,
)
from gamdl.download import Downloader, PathFormatter
from gamdl.drm import Drm, DrmConfigurationError, DrmLicenseError
from gamdl.exceptions import GamdlError
from gamdl.media import MediaResolver, SongCodec
from gamdl.media.exceptions import MediaNotFoundError, MediaNotStreamableError, UnsupportedMediaError
from gamdl.media.url import AppleMusicUrlInfo
from groovenet_client.provider.files import audio_files_since, file_size, non_empty_audio_file
from groovenet_client.provider.usage import error_outcome, record_call

from .cookies import synced_cookie_path
from .lossless import convert_alac_to_flac
from .manifest import record_wrapper_session
from .wrapper import WrapperNotReady, check_wrapper_ready, wrapper_url


def resolve_gamdl_cookie_file() -> str | None:
    configured_path = os.getenv("GAMDL_COOKIE_FILE")
    # The file the app handed this provider comes first (#1724); the shared-volume paths are the
    # previous release's way and keep working until it goes.
    candidates: list[str] = [synced_cookie_path()]

    if configured_path:
        candidates.append(configured_path)

    # Backwards-compatible fallbacks for older local setups.
    candidates.extend(
        [
            "/app/cookies/gamdl_cookies.txt",
            "/app/cookies/music.apple.com_cookies.txt",
        ]
    )

    seen: set[str] = set()
    for path in candidates:
        if not path or path in seen:
            continue
        seen.add(path)
        if os.path.exists(path):
            return path

    return configured_path


# gamdl picks a stream per track from a codec priority list. Its default, HLS
# `aac`, is the same 256 kbps AAC that 3.x called aac-web. ALAC is decrypted
# from a Wrapper v2 1.0.0 session (#1147), so lossless is requested only when
# one is configured; every other setting gets the default.
DEFAULT_CODEC_PRIORITY = ("aac",)
LOSSLESS_CODEC_PRIORITY = ("alac-lossless", "aac")

GAMDL_TIMEOUT_SECONDS = 600


def gamdl_wrapper_url() -> str | None:
    """The Wrapper v2 base URL from GAMDL_WRAPPER_URL, or None when unset."""
    return wrapper_url()


def gamdl_codec_priority(quality: str) -> tuple[str, ...]:
    """Map the gamdl_settings audio_quality value onto a gamdl codec priority."""
    if quality != "lossless":
        return DEFAULT_CODEC_PRIORITY

    if not gamdl_wrapper_url():
        logger.warning("Lossless requested but GAMDL_WRAPPER_URL is not set; downloading AAC")
        return DEFAULT_CODEC_PRIORITY

    return LOSSLESS_CODEC_PRIORITY


def usable_gamdl_cookie_file() -> str | None:
    """The resolved cookie file when it holds Apple entries, else None (with a warning)."""
    cookie_file = resolve_gamdl_cookie_file()
    if not cookie_file:
        logger.info("No cookie file specified")
        return None
    if not os.path.exists(cookie_file):
        logger.warning(f"Cookie file not found: {cookie_file}")
        return None
    try:
        with open(cookie_file) as f:
            content = f.read().strip()
    except Exception as e:
        logger.warning(f"Could not validate cookie file: {e}")
        return None
    if not content:
        logger.warning("Cookie file is empty")
        return None
    if "apple" not in content.lower():
        logger.warning("Cookie file may not contain Apple Music cookies")
        return None

    apple_lines = [line for line in content.split("\n") if "apple" in line.lower()]
    logger.info(f"Using gamdl cookie file: {cookie_file}")
    logger.info(f"Using cookie file with {len(apple_lines)} Apple entries")
    return cookie_file


class WrapperSignInRequired(Exception):
    """The wrapper asked for an Apple ID login, which a worker cannot answer."""


async def _wrapper_sign_in_required(*_args: object) -> str:
    raise WrapperSignInRequired("Wrapper v2 is signed out - sign in to the wrapper, then retry")


@dataclass(frozen=True)
class GamdlOutcome:
    """One track gamdl published or found already on disk."""

    media_id: str
    status: str  # downloaded | overwritten | skipped (already exists)
    path: str
    catalog_id: str | None = None
    album_ids: tuple[str, ...] = ()


def describe_gamdl_error(error: Exception, subscription_confirmed: bool = True, wrapper_auth: bool = False) -> str:
    """The message the app shows for a gamdl failure, by exception type."""
    if isinstance(error, (WrapperSignInRequired, WrapperNotReady)):
        return str(error)
    if isinstance(error, GamdlAuthenticationError):
        if wrapper_auth:
            return "Authentication failed - the Apple Music wrapper session may need signing in again (the cookie file is not used)"
        return "Authentication failed - cookie file may be expired or invalid"
    if isinstance(error, GamdlRateLimitError):
        return "Rate limited by Apple Music - please try again later"
    if isinstance(error, MediaNotFoundError):
        return "Track not found on Apple Music"
    if isinstance(error, GamdlApiResponseError) and error.status_code == 404:
        return "Track not found on Apple Music"
    if isinstance(error, UnsupportedMediaError):
        return f"Unsupported Apple Music URL: {error}"
    if not subscription_confirmed and isinstance(error, (MediaNotStreamableError, DrmLicenseError)):
        return "Apple Music subscription required"
    if isinstance(error, MediaNotStreamableError):
        return "Track not available in your region"
    if isinstance(error, DrmConfigurationError):
        return f"Decryption backend unavailable: {error}"
    return f"gamdl failed: {type(error).__name__}: {error}"


async def _open_apple_music(
    stack: AsyncExitStack, cookie_file: str | None, wrapper_url: str | None
) -> tuple[AppleMusicApi, WrapperApi | None]:
    if wrapper_url:
        check_wrapper_ready(wrapper_url)
        try:
            wrapper = await stack.enter_async_context(
                await WrapperApi.create(
                    base_url=wrapper_url,
                    get_credentials=_wrapper_sign_in_required,
                    get_2fa_code=_wrapper_sign_in_required,
                )
            )
            api = await stack.enter_async_context(await AppleMusicApi.from_wrapper(wrapper))
        except WrapperSignInRequired:
            raise
        except Exception:
            # The trusted credentials endpoint can return tokens. Never expose
            # response bodies or library exception details in job errors/logs.
            raise WrapperNotReady(
                "Wrapper v2 session could not be opened; run just wrapper-status and sign in again"
            ) from None
        return api, wrapper
    api = await stack.enter_async_context(await AppleMusicApi.from_cookies(cookie_file))
    return api, None


async def _catalog_ids(media: object) -> tuple[str | None, tuple[str, ...]]:
    """The song and album IDs Apple's catalog returned, for the URL-mismatch guard."""
    try:
        metadata = await media.get_metadata()
    except GamdlError:
        return None, ()
    albums = metadata.get("relationships", {}).get("albums", {}).get("data", [])
    return metadata.get("id"), tuple(a["id"] for a in albums if a.get("id"))


async def run_gamdl(
    url: str,
    output_dir: str,
    codec_priority: tuple[str, ...],
    *,
    cookie_file: str | None,
    wrapper_url: str | None,
    log: Callable[[str], None],
    sample_rate_cap: int = 48000,
) -> list[GamdlOutcome]:
    """Download every track `url` resolves to through gamdl's Python API.

    Like `gamdl rip`, a track the storefront cannot play is skipped so the rest
    of an album still downloads; any other error stops the run (fail-fast). If
    nothing was published, the first skip reason is raised instead.
    """
    outcomes: list[GamdlOutcome] = []
    skips: list[Exception] = []
    subscription_confirmed = True
    try:
        async with AsyncExitStack() as stack:
            api, wrapper = await _open_apple_music(stack, cookie_file, wrapper_url)
            subscription_confirmed = api.active_subscription
            if not subscription_confirmed:
                log("Apple Music subscription was not confirmed for this account")
            downloader = Downloader(
                drm=Drm.from_widevine(api),
                wrapper_api=wrapper,
                path_formatter=PathFormatter(output_dir),
            )
            codecs = [SongCodec(codec) for codec in codec_priority]
            async for media in MediaResolver(api).from_url(url):
                try:
                    result = await downloader.download(media, codec_priority=codecs)
                except (MediaNotFoundError, MediaNotStreamableError) as e:
                    log(f"gamdl skipped {media.id}: {e}")
                    skips.append(e)
                    continue
                catalog_id, album_ids = await _catalog_ids(media)
                path = str(result.path)
                if result.codec in (SongCodec.ALAC_LOSSLESS, SongCodec.ALAC_HIRES) or (result.codec is None):
                    path = convert_alac_to_flac(path, sample_rate_cap=sample_rate_cap)
                outcome = GamdlOutcome(result.media_id, result.status.value, path, catalog_id, album_ids)
                codec = result.codec.value if result.codec else "existing file"
                log(f"gamdl {outcome.status} {outcome.media_id} ({codec}): {outcome.path}")
                outcomes.append(outcome)
    except Exception as e:
        raise Exception(describe_gamdl_error(e, subscription_confirmed, wrapper_url is not None)) from e

    if not outcomes and skips:
        raise Exception(describe_gamdl_error(skips[0], subscription_confirmed, wrapper_url is not None)) from skips[0]
    return outcomes


def expected_apple_music_ids(url: str) -> tuple[str | None, str | None]:
    """The (song, album) IDs a URL names; either is None when it names none."""
    try:
        info = AppleMusicUrlInfo.parse(url)
    except UnsupportedMediaError:
        return None, None
    if info.sub_id:
        return info.sub_id, info.media_id if info.kind == "album" else None
    if info.kind == "song":
        return info.media_id, None
    return None, None


def check_url_mismatch(url: str, outcomes: list[GamdlOutcome], log: Callable[[str], None]) -> None:
    """Log loudly when Apple's catalog served a different song or album than the URL names."""
    song_id, album_id = expected_apple_music_ids(url)
    if not song_id:
        return
    for outcome in outcomes:
        served_song = outcome.catalog_id or outcome.media_id
        if served_song != song_id:
            message = f"URL MISMATCH: Expected {url}, gamdl processed song {served_song}"
        elif album_id and outcome.album_ids and album_id not in outcome.album_ids:
            message = (
                f"URL MISMATCH: Expected {url}, gamdl processed song {served_song} "
                f"from album {', '.join(outcome.album_ids)}"
            )
        else:
            continue
        logger.error(message)
        log(message)


def download_with_gamdl(
    url: str,
    output_dir: str,
    track_id: str,
    job_data: Mapping[str, Any] | None = None,
    log_sink: list[str] | None = None,
    fallback_info: dict[str, str] | None = None,
) -> str | None:
    """Download one Apple Music URL with gamdl.

    `fallback_info`, when given, is filled with `fallback` and `fallback_reason` if a
    lossless attempt failed and the file came down as AAC instead (#1392).
    """

    def log(message: str) -> None:
        logger.info(message)
        if log_sink is not None:
            log_sink.append(message)

    try:
        quality = "best"
        if job_data and "quality" in job_data:
            quality = job_data["quality"]

        sample_rate_cap = (job_data or {}).get("sample_rate_cap", 48000)
        codec_priority = gamdl_codec_priority(quality)
        if codec_priority == LOSSLESS_CODEC_PRIORITY and sample_rate_cap > 48000:
            codec_priority = ("alac-hires", "alac-lossless", "aac")
        # The wrapper signs in for ALAC only; AAC keeps using the cookie file,
        # so a broken wrapper never stops the default path.
        wrapper_url = gamdl_wrapper_url() if quality == "lossless" else None
        cookie_file = None
        if wrapper_url is None:
            cookie_file = usable_gamdl_cookie_file()
            if cookie_file is None:
                raise Exception("Authentication failed - no usable Apple Music cookie file")

        before_files: set = set()
        try:
            before_files = set(os.listdir(output_dir))
        except Exception:
            pass

        log(f"gamdl {url} (codecs: {','.join(codec_priority)}, auth: {'wrapper' if wrapper_url else 'cookies'})")
        started = time.monotonic()
        try:
            outcomes = asyncio.run(
                asyncio.wait_for(
                    run_gamdl(
                        url,
                        output_dir,
                        codec_priority,
                        cookie_file=cookie_file,
                        wrapper_url=wrapper_url,
                        log=log,
                        sample_rate_cap=sample_rate_cap,
                    ),
                    GAMDL_TIMEOUT_SECONDS,
                )
            )
        except Exception as e:
            record_call("apple_music", "download", error_outcome(e), (time.monotonic() - started) * 1000)
            raise
        record_call(
            "apple_music",
            "download",
            "ok",
            (time.monotonic() - started) * 1000,
            bytes_written=sum(file_size(o.path) for o in outcomes if o.status != "skipped"),
        )
        check_url_mismatch(url, outcomes, log)

        # Handle "already exists": gamdl skipped a file it had published before.
        for outcome in outcomes:
            if outcome.status != "skipped" or not non_empty_audio_file(outcome.path):
                continue
            logger.info(f"gamdl found existing file: {outcome.path}")
            new_filepath = os.path.join(output_dir, f"{track_id}{os.path.splitext(outcome.path)[1]}")
            try:
                shutil.copy2(outcome.path, new_filepath)
                return new_filepath
            except Exception as e:
                logger.warning(f"Could not copy file: {e}, using original path")
                return outcome.path

        downloaded_files = [o.path for o in outcomes if o.status != "skipped" and non_empty_audio_file(o.path)]
        if not downloaded_files:
            downloaded_files = audio_files_since(output_dir, before_files)
        if not downloaded_files:
            raise Exception(f"Downloaded file not found for track_id {track_id}")

        return max(downloaded_files, key=os.path.getsize)

    except Exception as e:
        if quality == "lossless" and gamdl_wrapper_url() and (job_data or {}).get("lossless_fallback", True):
            wrapper_signed_out = str(e).startswith("Wrapper v2 ") and "signed out" in str(e)
            reason = str(e) if str(e).startswith("Wrapper v2 ") else "download or conversion error"
            if fallback_info is not None:
                fallback_info["fallback"] = "aac"
                fallback_info["fallback_reason"] = "wrapper_signed_out" if wrapper_signed_out else "download_error"
            if wrapper_signed_out:
                record_wrapper_session("signed_out")
            log(f"Lossless download failed ({reason}); retrying as AAC using cookies (lossless_fallback enabled)")
            # A failed ALAC conversion can leave gamdl's original .m4a in
            # its cache. Retry in a fresh directory so AAC cannot skip/reuse it.
            retry_dir = tempfile.mkdtemp(prefix="aac-retry-", dir=output_dir)
            return download_with_gamdl(
                url, retry_dir, track_id, {**(job_data or {}), "quality": "best"}, log_sink, fallback_info
            )
        error_msg = (
            "Download timeout (10 minutes) - try lower quality or check connection"
            if isinstance(e, TimeoutError)
            else str(e)
        )
        if not isinstance(e, TimeoutError) and "gamdl error:" not in error_msg:
            error_msg = f"gamdl error: {error_msg}"
        logger.error(f"gamdl download failed for {url}: {error_msg}")
        raise Exception(error_msg)
