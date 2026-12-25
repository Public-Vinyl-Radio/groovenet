"""The provider kit: heartbeat, claim loop, lease, result rules, drain."""

import os
import threading
import time

import pytest
from groovenet_client import GroovenetApiError
from groovenet_client import provider as kit
from groovenet_client.provider import healthcheck
from groovenet_client.provider.testing import StubApp, check_fetch

MANIFEST = {
    "contract": 1,
    "id": "demo",
    "name": "Demo",
    "version": "1.0.0",
    "kind": "fetch",
    "accepts": [{"link_kind": "youtube"}],
    "scopes": ["track"],
    "capabilities": {
        "match": False,
        "lossless": False,
        "formats": ["m4a"],
        "needs_credentials": False,
        "max_concurrency": 1,
    },
}


def make_job(**overrides):
    job = {
        "contract": 1,
        "job_id": "j1",
        "provider": "demo",
        "op": "fetch",
        "scope": "track",
        "attempt": 1,
        "lease_seconds": 90,
        "target": {"friend_id": 1, "release_id": None, "tracks": []},
        "source": {"url": "https://example.test/a", "link_kind": "youtube"},
        "options": {},
        "output": {"dir": "j1-1"},
    }
    job.update(overrides)
    return job


def write_file(name="a.m4a"):
    def fetch(job, ctx):
        with open(os.path.join(ctx.output_dir, name), "wb") as f:
            f.write(b"x")
        return {"status": "completed", "files": [{"path": name, "format": "m4a", "bytes": 1}]}

    return fetch


def test_check_fetch_accepts_a_good_provider(tmp_path):
    app = check_fetch(write_file(), make_job(), str(tmp_path))
    assert app.results[0][1]["status"] == "completed"
    assert (tmp_path / "j1-1" / "a.m4a").exists()


def test_a_failure_is_reported_with_its_code(tmp_path):
    def fetch(job, ctx):
        raise kit.FetchFailed("not_found", "gone", retryable=False)

    app = check_fetch(fetch, make_job(), str(tmp_path))
    result = app.results[0][1]
    assert result["status"] == "failed"
    assert result["error"] == {"code": "not_found", "message": "gone", "retryable": False}


def test_an_unexpected_error_still_ends_the_job_and_is_reported_to_on_error(tmp_path):
    seen = []

    def fetch(job, ctx):
        raise RuntimeError("boom")

    app = StubApp()
    kit.run_job(make_job(), fetch, app.as_client(), app.as_client(), str(tmp_path), seen.append)
    assert app.results[0][1]["error"]["code"] == "internal"
    assert [str(e) for e in seen] == ["boom"]
    assert any("ERROR: boom" in str(p) for _, p in app.progress)


@pytest.mark.parametrize("bad", ["../escape.m4a", "/etc/passwd", "a/../../b.m4a", ""])
def test_a_path_outside_the_output_dir_is_replaced_by_a_failure(tmp_path, bad):
    def fetch(job, ctx):
        return {"status": "completed", "files": [{"path": bad, "format": "m4a", "bytes": 1}]}

    app = check_fetch(fetch, make_job(), str(tmp_path))
    result = app.results[0][1]
    assert result["status"] == "failed" and result["error"]["code"] == "internal"


def test_a_symlink_that_leaves_the_output_dir_is_refused(tmp_path):
    outside = tmp_path / "outside.m4a"
    outside.write_bytes(b"x")

    def fetch(job, ctx):
        os.symlink(outside, os.path.join(ctx.output_dir, "link.m4a"))
        return {"status": "completed", "files": [{"path": "link.m4a", "format": "m4a", "bytes": 1}]}

    app = check_fetch(fetch, make_job(), str(tmp_path / "in"))
    assert app.results[0][1]["status"] == "failed"


def test_a_job_of_another_contract_is_refused(tmp_path):
    app = check_fetch(write_file(), make_job(contract=2), str(tmp_path))
    assert app.results[0][1]["error"]["code"] == "invalid_job"


def test_a_lost_lease_stops_the_final_renewal_and_the_409_on_result_is_tolerated(tmp_path):
    class Refusing(StubApp):
        def report_provider_result(self, job_id, payload, *, timeout=None):
            raise GroovenetApiError(409, "queued again")

    app = Refusing(lose_lease=True)
    kit.run_job(make_job(), write_file(), app.as_client(), app.as_client(), str(tmp_path))
    assert len(app.progress) == 1  # the entry renewal lost the lease; no renewal after fetch


def test_other_result_errors_go_to_on_error(tmp_path):
    seen = []

    class Broken(StubApp):
        def report_provider_result(self, job_id, payload, *, timeout=None):
            raise GroovenetApiError(500, "down")

    app = Broken()
    kit.run_job(make_job(), write_file(), app.as_client(), app.as_client(), str(tmp_path), seen.append)
    assert len(seen) == 1

    class Offline(StubApp):
        def report_provider_result(self, job_id, payload, *, timeout=None):
            raise ConnectionError("no route")

    seen.clear()
    app = Offline()
    kit.run_job(make_job(), write_file(), app.as_client(), app.as_client(), str(tmp_path), seen.append)
    assert len(seen) == 1


def test_renewal_errors_never_raise(tmp_path):
    class Flaky(StubApp):
        calls = 0

        def report_provider_progress(self, job_id, payload, *, timeout=None):
            self.calls += 1
            raise GroovenetApiError(500, "down") if self.calls % 2 else ConnectionError("x")

    app = Flaky()
    kit.run_job(make_job(), write_file(), app.as_client(), app.as_client(), str(tmp_path))
    assert app.results


def test_the_lease_thread_renews_while_fetch_blocks(tmp_path):
    def slow(job, ctx):
        time.sleep(1.4)
        return {"status": "completed", "files": []}

    app = StubApp()
    # lease_seconds 3 -> renewed every second
    kit.run_job(make_job(lease_seconds=3), slow, app.as_client(), app.as_client(), str(tmp_path))
    assert len(app.progress) >= 3  # on entry, once from the thread, once after fetch


def test_heartbeat_sends_manifest_with_health_and_warns_on_unsupported_contract(caplog):
    app = StubApp()
    assert kit.send_heartbeat(app.as_client(), MANIFEST, lambda: {"state": "degraded"})
    assert app.heartbeats[0][1]["health"] == {"state": "degraded"}
    assert app.heartbeats[0][1]["id"] == "demo"
    assert kit.send_heartbeat(app.as_client(), MANIFEST, None)
    assert app.heartbeats[1][1]["health"] == {"state": "ok"}

    class Old(StubApp):
        def register_provider(self, provider_id, heartbeat, *, timeout=None):
            return {"contract_supported": False, "supported_contract": 2}

    assert kit.send_heartbeat(Old().as_client(), MANIFEST, None)
    assert "does not speak provider contract" in caplog.text


def test_a_failed_heartbeat_is_swallowed():
    class Old(StubApp):
        def register_provider(self, provider_id, heartbeat, *, timeout=None):
            raise GroovenetApiError(404, "no route")

    assert kit.send_heartbeat(Old().as_client(), MANIFEST, None) is False


def test_run_claims_runs_and_drains_on_stop(tmp_path):
    app = StubApp([make_job(), make_job(job_id="j2", output={"dir": "j2-1"})])
    stop = threading.Event()
    ticks = []
    stopped = []
    alive = tmp_path / "alive"

    original = app.next_provider_job

    def next_job(provider_id, wait=15, *, timeout=None):
        job = original(provider_id, wait, timeout=timeout)
        if job is None:
            stop.set()
        return job

    app.next_provider_job = next_job  # type: ignore[method-assign]
    kit.run(
        MANIFEST,
        write_file(),
        lambda: {"state": "ok"},
        incoming_dir=str(tmp_path / "in"),
        alive_file=str(alive),
        client_factory=app.as_client,
        stop=stop,
        tick=lambda: ticks.append(1),
        on_stop=lambda: stopped.append(1),
        install_signal_handlers=False,
        heartbeat_interval=0.05,
    )
    assert [r[0] for r in app.results] == ["j1", "j2"]
    assert len(ticks) == 3 and stopped == [1]
    assert alive.exists() and app.heartbeats


def test_run_backs_off_when_the_app_cannot_be_reached(tmp_path, monkeypatch, caplog):
    monkeypatch.setattr(kit, "CLAIM_BACKOFF", 0)
    stop = threading.Event()
    calls = []

    class Down(StubApp):
        def next_provider_job(self, provider_id, wait=15, *, timeout=None):
            calls.append(1)
            if len(calls) == 3:
                stop.set()
            raise GroovenetApiError(404, "no route")

    app = Down()
    kit.run(
        MANIFEST,
        write_file(),
        incoming_dir=str(tmp_path),
        alive_file=str(tmp_path / "alive"),
        client_factory=app.as_client,
        stop=stop,
        install_signal_handlers=False,
    )
    assert len(calls) == 3
    assert caplog.text.count("Could not claim demo jobs") == 1  # warned once, not per pass


def test_run_installs_signal_handlers_that_stop_the_loop(tmp_path, monkeypatch):
    handlers = {}
    monkeypatch.setattr(kit.signal, "signal", lambda sig, fn: handlers.setdefault(sig, fn))
    stop = threading.Event()
    stop.set()
    app = StubApp()
    kit.run(
        MANIFEST,
        write_file(),
        incoming_dir=str(tmp_path),
        alive_file=str(tmp_path / "alive"),
        client_factory=app.as_client,
        stop=stop,
    )
    assert set(handlers) == {kit.signal.SIGTERM, kit.signal.SIGINT}
    other = threading.Event()
    kit.run  # handlers close over `stop`
    handlers[kit.signal.SIGTERM](None, None)
    assert stop.is_set() and not other.is_set()


def test_run_builds_clients_from_the_environment(tmp_path, monkeypatch):
    built = []

    class Fake(StubApp):
        pass

    def fake_client(url, **kwargs):
        built.append((url, kwargs))
        return Fake()

    monkeypatch.setattr(kit, "GroovenetClient", fake_client)
    monkeypatch.setenv("APP_URL", "http://app.test")
    monkeypatch.setenv("PROVIDER_INCOMING_DIR", str(tmp_path))
    monkeypatch.setenv("PROVIDER_ALIVE_FILE", str(tmp_path / "alive"))
    stop = threading.Event()
    stop.set()
    kit.run(MANIFEST, write_file(), stop=stop, install_signal_handlers=False, client_name="demo")
    assert built and built[0][0] == "http://app.test" and built[0][1]["client_name"] == "demo"


def test_touch_failure_is_logged_not_raised(tmp_path, caplog):
    kit.touch(str(tmp_path / "missing" / "alive"))
    assert "Could not touch" in caplog.text


def test_healthcheck(tmp_path, monkeypatch):
    alive = tmp_path / "alive"
    assert healthcheck.check(str(alive)) == 1  # never touched
    alive.touch()
    assert healthcheck.check(str(alive)) == 0
    assert healthcheck.check(str(alive), now=time.time() + healthcheck.MAX_AGE + 1) == 1
    monkeypatch.setenv("PROVIDER_ALIVE_FILE", str(alive))
    assert healthcheck.check() == 0


def test_failures_without_an_error_hook_are_still_contained(tmp_path):
    class Broken(StubApp):
        def report_provider_result(self, job_id, payload, *, timeout=None):
            raise GroovenetApiError(500, "down") if job_id == "j1" else ConnectionError("x")

    def crash(job, ctx):
        raise RuntimeError("boom")

    app = Broken()
    kit.run_job(make_job(), crash, app.as_client(), app.as_client(), str(tmp_path))
    kit.run_job(make_job(job_id="j2"), crash, app.as_client(), app.as_client(), str(tmp_path))


def test_the_heartbeat_repeats_until_stopped(tmp_path):
    stop = threading.Event()

    class Counting(StubApp):
        def register_provider(self, provider_id, heartbeat, *, timeout=None):
            result = super().register_provider(provider_id, heartbeat, timeout=timeout)
            if len(self.heartbeats) == 3:
                stop.set()
            return result

    app = Counting()
    kit.run(
        MANIFEST,
        write_file(),
        incoming_dir=str(tmp_path),
        alive_file=str(tmp_path / "alive"),
        client_factory=app.as_client,
        stop=stop,
        install_signal_handlers=False,
        heartbeat_interval=0.01,
        claim_wait=0,
    )
    assert len(app.heartbeats) >= 3
