"""Scan a folder for audio, offer what is stable, copy what the app accepts (#1679, design §5.1).

Scan, not inotify: events are unreliable on Docker Desktop bind mounts and network shares. A
file is offered once its size and mtime are the same in two scans (a rip that is still being
written changes between them). The folder is mounted read-only, and nothing here moves,
renames or deletes an original: an accepted file is *copied* into the provider's own incoming
directory and reported, and the app attaches the copy.
"""

import hashlib
import os
import shutil
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field

from common.config import logger
from groovenet_client.client import GroovenetApiError, GroovenetClient
from groovenet_client.providers import FetchResult, ImportAcceptedOffer, ImportOfferFile

from .manifest import WATCH_FOLDER_ID, set_health
from .tags import probe

AUDIO_EXTENSIONS = frozenset(
    {".flac", ".mp3", ".m4a", ".mp4", ".aac", ".wav", ".aif", ".aiff", ".ogg", ".opus", ".wma"}
)
#: Files per offer request; the app's cap is 200.
OFFER_BATCH = 50
#: Seconds to wait between the two looks of a manual scan, so "Scan now" can offer a settled file.
RECHECK_SECONDS = 2.0

Signature = tuple[int, int]  # (size in bytes, mtime in ns)


def sha256_of(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


@dataclass
class Scanner:
    root: str
    incoming: str
    client: GroovenetClient
    scan_seconds: float = 300
    clock: Callable[[], float] = time.monotonic
    sleep: Callable[[float], None] = time.sleep
    #: path -> signature at the previous scan (not yet stable until seen twice)
    seen: dict[str, Signature] = field(default_factory=dict)
    #: path -> signature already offered, so a file is offered once
    offered: dict[str, Signature] = field(default_factory=dict)
    #: path -> (signature, sha256), so an unchanged file is not hashed again
    hashes: dict[str, tuple[Signature, str]] = field(default_factory=dict)
    last_scan: float = float("-inf")

    # ── scanning ──────────────────────────────────────────────────────────────

    def walk(self) -> Iterator[tuple[str, Signature]]:
        """Audio files under the folder with their signature. Hidden names and symlinks are skipped."""
        for directory, dirs, files in os.walk(self.root, followlinks=False):
            dirs[:] = sorted(d for d in dirs if not d.startswith("."))
            for name in sorted(files):
                if name.startswith(".") or os.path.splitext(name)[1].lower() not in AUDIO_EXTENSIONS:
                    continue
                path = os.path.join(directory, name)
                try:
                    if os.path.islink(path):
                        continue
                    stat = os.stat(path)
                except OSError:
                    continue
                yield path, (stat.st_size, stat.st_mtime_ns)

    def stable_files(self) -> list[tuple[str, Signature]]:
        """One scan: files whose signature matches the last scan's and that were not offered yet."""
        current = dict(self.walk())
        stable = [
            (path, sig)
            for path, sig in current.items()
            if self.seen.get(path) == sig and self.offered.get(path) != sig and sig[0] > 0
        ]
        self.seen = current
        return stable

    def describe(self, path: str, signature: Signature) -> ImportOfferFile | None:
        probed = probe(path)
        if probed is None:
            logger.info("Skipping %s: not readable audio", path)
            return None
        tags, duration, codec = probed
        cached = self.hashes.get(path)
        digest = cached[1] if cached and cached[0] == signature else sha256_of(path)
        self.hashes[path] = (signature, digest)
        return {
            "sha256": digest,
            "path": os.path.relpath(path, self.root),
            "size_bytes": signature[0],
            "duration_seconds": duration,
            "format": codec,
            "tags": tags,
        }

    def scan(self) -> int:
        """Look at the folder and offer what is stable. Returns how many files were offered."""
        self.last_scan = self.clock()
        if not os.path.isdir(self.root):
            set_health({"state": "down", "detail": "The watched folder is not mounted"})
            return 0
        set_health({"state": "ok"})
        files: list[ImportOfferFile] = []
        signatures: dict[str, Signature] = {}
        for path, signature in self.stable_files():
            try:
                offer = self.describe(path, signature)
            except OSError as error:  # a file that vanished or is unreadable now: next scan
                logger.warning("Could not read %s: %s", path, error)
                continue
            if offer is None:
                self.offered[path] = signature  # not audio: not worth probing again until it changes
                continue
            files.append(offer)
            signatures[offer["path"]] = signature
        for start in range(0, len(files), OFFER_BATCH):
            self.offer(files[start : start + OFFER_BATCH], signatures)
        return len(files)

    def offer(self, batch: list[ImportOfferFile], signatures: dict[str, Signature]) -> None:
        try:
            response = self.client.offer_files(WATCH_FOLDER_ID, {"contract": 1, "files": batch}, timeout=60)
        except Exception as error:  # the app is down or restarting: they stay unoffered
            logger.warning("Could not offer %d files: %s", len(batch), error)
            return
        for file in batch:
            self.offered[os.path.join(self.root, file["path"])] = signatures[file["path"]]
        counts: dict[str, int] = {}
        for decision in response["offers"]:
            counts[decision["status"]] = counts.get(decision["status"], 0) + 1
        logger.info("Offered %d files: %s", len(batch), counts)

    # ── copying ───────────────────────────────────────────────────────────────

    def source_of(self, relative: str) -> str | None:
        """The original, only if it lies inside the watched folder."""
        root = os.path.realpath(self.root)
        path = os.path.realpath(os.path.join(root, relative))
        return path if path.startswith(root + os.sep) and os.path.isfile(path) else None

    def copy_offer(self, offer: ImportAcceptedOffer) -> FetchResult:
        """Copy one accepted file into its output directory and describe it. The original stays."""
        source = self.source_of(offer["path"])
        if source is None:
            return _failed("not_found", f"{offer['path']} is no longer in the watched folder")
        output = os.path.join(self.incoming, offer["output_dir"])
        name = os.path.basename(source)
        destination = os.path.join(output, name)
        temporary = os.path.join(output, f".{name}.part")
        try:
            os.makedirs(output, exist_ok=True)
            shutil.copyfile(source, temporary)
            digest = sha256_of(temporary)
            if digest != offer["sha256"]:
                os.unlink(temporary)
                # Changed since it was offered: forget it so the next scan offers the new content.
                self.offered.pop(source, None)
                return _failed("source_changed", f"{offer['path']} changed after it was offered")
            os.replace(temporary, destination)
        except OSError as error:
            return _failed("internal", f"Could not copy {offer['path']}: {error}")
        return {
            "status": "completed",
            "files": [
                {
                    "path": name,
                    "format": os.path.splitext(name)[1].lstrip(".").lower() or "unknown",
                    "bytes": os.path.getsize(destination),
                    "sha256": digest,
                }
            ],
        }

    def copy_accepted(self, accepted: list[ImportAcceptedOffer]) -> None:
        for offer in accepted:
            result = self.copy_offer(offer)
            try:
                outcome = self.client.report_import_result(WATCH_FOLDER_ID, offer["offer_id"], result, timeout=60)
                logger.info("Offer %s: %s", offer["offer_id"], outcome["outcome"])
            except GroovenetApiError as error:
                logger.warning("The app refused the result of offer %s: %s", offer["offer_id"], error)
            except Exception as error:
                logger.warning("Could not report offer %s: %s", offer["offer_id"], error)

    # ── the loop's step ───────────────────────────────────────────────────────

    def tick(self) -> None:
        """Once per pass of the kit's loop: copy what was accepted, scan when due or asked to."""
        scan_now = False
        try:
            pending = self.client.next_import_offers(WATCH_FOLDER_ID, timeout=15)
        except Exception as error:
            logger.warning("Could not ask the app for accepted offers: %s", error)
            pending = None
        if pending is not None:
            self.copy_accepted(pending["accepted"])
            scan_now = pending["scan_requested"]
        if scan_now:
            logger.info("Scan requested from the app")
            self.scan()  # first look: records signatures
            self.sleep(RECHECK_SECONDS)
            self.scan()  # second look: settled files are offered
        elif self.clock() - self.last_scan >= self.scan_seconds:
            self.scan()


def _failed(code: str, message: str) -> FetchResult:
    return {"status": "failed", "error": {"code": code, "message": message, "retryable": False}, "files": []}  # type: ignore[typeddict-item]
