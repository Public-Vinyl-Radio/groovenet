"""A stub app and a rules check for a provider's ``fetch`` (design §3.8).

A provider runs ``check_fetch`` in its own tests: it drives one job through the kit against a
stub app and fails when the provider breaks a rule of the contract (a result for every claimed
job, files inside ``output.dir``, the lease renewed).
"""

import tempfile
from typing import Any

from ..client import GroovenetApiError, GroovenetClient
from ..providers import PROVIDER_CONTRACT_VERSION, FetchResult, ProviderJob
from . import FetchFn, run_job


class StubApp:
    """Stands in for ``GroovenetClient``: records every call a provider makes."""

    def __init__(self, jobs: list[ProviderJob] | None = None, lose_lease: bool = False):
        self.jobs = list(jobs or [])
        self.lose_lease = lose_lease
        self.heartbeats: list[Any] = []
        self.progress: list[tuple[str, Any]] = []
        self.results: list[tuple[str, FetchResult]] = []

    def register_provider(self, provider_id: str, heartbeat: Any, *, timeout: float | None = None) -> Any:
        self.heartbeats.append((provider_id, heartbeat))
        return {"contract_supported": True, "supported_contract": PROVIDER_CONTRACT_VERSION}

    def next_provider_job(
        self, provider_id: str, wait: int = 15, *, timeout: float | None = None
    ) -> ProviderJob | None:
        return self.jobs.pop(0) if self.jobs else None

    def report_provider_progress(self, job_id: str, payload: Any, *, timeout: float | None = None) -> Any:
        self.progress.append((job_id, payload))
        if self.lose_lease:
            raise GroovenetApiError(409, "lease lost")
        return {"ok": True}

    def report_provider_result(self, job_id: str, payload: FetchResult, *, timeout: float | None = None) -> Any:
        self.results.append((job_id, payload))
        return {"outcome": payload["status"]}

    def as_client(self) -> GroovenetClient:
        return self  # type: ignore[return-value]


def check_fetch(fetch: FetchFn, job: ProviderJob, incoming_dir: str | None = None) -> StubApp:
    """Run ``job`` through ``fetch`` and assert the rules a provider must keep. Returns the stub."""
    app = StubApp()
    with tempfile.TemporaryDirectory() as scratch:
        run_job(job, fetch, app.as_client(), app.as_client(), incoming_dir or scratch)
    assert len(app.results) == 1, "a claimed job must get exactly one result"
    assert app.results[0][0] == job["job_id"]
    assert app.progress, "the lease must be renewed at least once"
    result = app.results[0][1]
    assert result["status"] in ("completed", "failed")
    if result["status"] == "failed":
        assert result.get("error"), "a failed result carries an error"
    return app
