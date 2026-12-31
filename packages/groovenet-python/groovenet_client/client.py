"""Small synchronous client; workers own retry and best-effort policy."""

import os
from typing import Any, Self, cast
from urllib.parse import quote

import requests

from .providers import (
    FetchResult,
    ImportNextResponse,
    ImportOffersBody,
    ImportOffersResponse,
    ProviderHeartbeat,
    ProviderHeartbeatResponse,
    ProviderJob,
    ProviderProgress,
    ProviderProgressResponse,
    ProviderResultResponse,
)
from .types import (
    CoverArtResult,
    FileStats,
    FingerprintPage,
    FingerprintUpsert,
    IngestResult,
    SetResult,
    StoredFingerprint,
    TrackUpdate,
    UsageBucket,
    UsageIngestResult,
)


class GroovenetApiError(RuntimeError):
    """An app response outside 200–299, with its status and best message."""

    def __init__(self, status: int, message: str):
        self.status = status
        self.message = message
        super().__init__(f"API Error: {message} (HTTP {status})")


class GroovenetClient:
    def __init__(
        self,
        base_url: str | None = None,
        *,
        timeout: float = 30,
        token: str | None = None,
        client_name: str = "worker",
        session: requests.Session | None = None,
    ):
        self.base_url = (base_url if base_url is not None else os.getenv("APP_URL", "http://app:3000")).rstrip("/")
        self.timeout = timeout
        self.session = session if session is not None else requests.Session()
        self.headers = {"X-Groovenet-Client": client_name}
        api_token = token if token is not None else os.getenv("GROOVENET_TOKEN")
        if api_token:
            self.headers["Authorization"] = f"Bearer {api_token}"

    def close(self) -> None:
        self.session.close()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def _request(self, method: str, path: str, *, timeout: float | None = None, **kwargs: Any) -> requests.Response:
        response = self.session.request(
            method,
            f"{self.base_url}{path}",
            headers=self.headers,
            timeout=self.timeout if timeout is None else timeout,
            # A redirect is a non-2xx response too; never turn it into success.
            allow_redirects=False,
            **kwargs,
        )
        if not 200 <= response.status_code < 300:
            try:
                body = response.json()
            except (ValueError, requests.RequestException):
                body = None
            message = (body.get("error") or body.get("message")) if isinstance(body, dict) else None
            response.close()
            raise GroovenetApiError(response.status_code, str(message or f"HTTP {response.status_code}"))
        return response

    def update_track(self, payload: TrackUpdate) -> None:
        with self._request("PATCH", "/api/tracks", json=payload):
            pass

    def report_job_outcome(self, job_id: str, *, timeout: float | None = None) -> None:
        with self._request("POST", f"/api/jobs/{quote(job_id, safe='')}/outcome", timeout=timeout):
            pass

    def extract_cover_art(self, release_id: str, friend_id: int, *, timeout: float | None = None) -> CoverArtResult:
        with self._request(
            "POST",
            f"/api/albums/{quote(release_id, safe='')}/artwork/match",
            params={"friend_id": friend_id},
            timeout=timeout,
        ) as response:
            return cast(CoverArtResult, response.json())

    def fetch_audio(self, filename: str, *, timeout: float | None = None) -> requests.Response:
        """Stream app audio. The caller must close the response (use `with`)."""
        return self._request("GET", "/api/audio", params={"filename": filename}, stream=True, timeout=timeout)

    def claim_ingest(self, ingest_id: str) -> None:
        with self._request("POST", f"/api/audio/ingest/{quote(ingest_id, safe='')}/claim"):
            pass

    def report_ingest_result(self, ingest_id: str, payload: IngestResult) -> None:
        with self._request("POST", f"/api/audio/ingest/{quote(ingest_id, safe='')}/result", json=payload):
            pass

    def claim_set_derivation(self, derivation_id: str) -> None:
        with self._request("POST", f"/api/set-derivations/{quote(derivation_id, safe='')}/claim"):
            pass

    def report_set_result(self, derivation_id: str, payload: SetResult) -> None:
        with self._request("POST", f"/api/set-derivations/{quote(derivation_id, safe='')}/result", json=payload):
            pass

    def upsert_fingerprint(self, payload: FingerprintUpsert) -> None:
        with self._request("POST", "/api/fingerprints", json=payload):
            pass

    def record_file_stats(self, payload: FileStats) -> None:
        with self._request("PATCH", "/api/fingerprints", json=payload):
            pass

    def register_provider(
        self, provider_id: str, heartbeat: ProviderHeartbeat, *, timeout: float | None = None
    ) -> ProviderHeartbeatResponse:
        """A download provider's heartbeat: its manifest and health, at start and every 30 s."""
        with self._request(
            "PUT", f"/api/providers/{quote(provider_id, safe='')}", json=heartbeat, timeout=timeout
        ) as response:
            return cast(ProviderHeartbeatResponse, response.json())

    def fetch_provider_file(self, provider_id: str, key: str, *, timeout: float | None = None) -> requests.Response:
        """Stream the secret file the owner uploaded for one of this provider's `secret_file` settings.

        Needs a provider token. Raises `GroovenetApiError` with status 404 until a file is uploaded.
        The caller must close the response (use `with`).
        """
        return self._request(
            "GET",
            f"/api/providers/{quote(provider_id, safe='')}/files/{quote(key, safe='')}",
            stream=True,
            timeout=timeout,
        )

    def next_provider_job(
        self, provider_id: str, wait: int = 15, *, timeout: float | None = None
    ) -> ProviderJob | None:
        """Claim the next leased job for this provider, or None after `wait` seconds (0-15) with none.

        The request is held open for up to `wait` seconds, so `timeout` must be longer than that.
        """
        with self._request(
            "POST", f"/api/providers/{quote(provider_id, safe='')}/jobs/next", params={"wait": wait}, timeout=timeout
        ) as response:
            if response.status_code == 204:
                return None
            return cast(ProviderJob, response.json())

    def report_provider_progress(
        self, job_id: str, payload: ProviderProgress, *, timeout: float | None = None
    ) -> ProviderProgressResponse:
        """Progress on a claimed job; also renews its lease. HTTP 409 means the lease is gone: stop."""
        with self._request(
            "POST", f"/api/provider-jobs/{quote(job_id, safe='')}/progress", json=payload, timeout=timeout
        ) as response:
            return cast(ProviderProgressResponse, response.json())

    def report_provider_result(
        self, job_id: str, payload: FetchResult, *, timeout: float | None = None
    ) -> ProviderResultResponse:
        """The result of a claimed job. The app attaches the files and records the outcome."""
        with self._request(
            "POST", f"/api/provider-jobs/{quote(job_id, safe='')}/result", json=payload, timeout=timeout
        ) as response:
            return cast(ProviderResultResponse, response.json())

    def offer_files(
        self, provider_id: str, payload: ImportOffersBody, *, timeout: float | None = None
    ) -> ImportOffersResponse:
        """An import provider's offer: files it found, with tags and hash. The app does the matching."""
        with self._request(
            "POST", f"/api/providers/{quote(provider_id, safe='')}/offers", json=payload, timeout=timeout
        ) as response:
            return cast(ImportOffersResponse, response.json())

    def next_import_offers(self, provider_id: str, *, timeout: float | None = None) -> ImportNextResponse:
        """Accepted offers to copy, and whether the owner asked for a scan now."""
        with self._request(
            "POST", f"/api/providers/{quote(provider_id, safe='')}/offers/next", timeout=timeout
        ) as response:
            return cast(ImportNextResponse, response.json())

    def report_import_result(
        self, provider_id: str, offer_id: int, payload: FetchResult, *, timeout: float | None = None
    ) -> ProviderResultResponse:
        """The result of copying one accepted offer; the app attaches the file."""
        with self._request(
            "POST",
            f"/api/providers/{quote(provider_id, safe='')}/offers/{int(offer_id)}/result",
            json=payload,
            timeout=timeout,
        ) as response:
            return cast(ProviderResultResponse, response.json())

    def post_usage(self, buckets: list[UsageBucket], *, timeout: float | None = None) -> UsageIngestResult:
        with self._request("POST", "/api/telemetry/usage", json={"buckets": buckets}, timeout=timeout) as response:
            return cast(UsageIngestResult, response.json())

    def list_fingerprints(
        self,
        fingerprint_type: str,
        fingerprint_version: str,
        *,
        limit: int,
        offset: int,
    ) -> FingerprintPage | list[StoredFingerprint]:
        with self._request(
            "GET",
            "/api/fingerprints",
            params={
                "fingerprint_type": fingerprint_type,
                "fingerprint_version": fingerprint_version,
                "limit": limit,
                "offset": offset,
            },
        ) as response:
            return cast(FingerprintPage | list[StoredFingerprint], response.json())
