"""The minimal example provider in the guide keeps meeting the contract."""

import importlib.util
import os
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from groovenet_client.provider import fetching
from groovenet_client.provider.testing import check_fetch

PATH = Path(__file__).resolve().parent.parent / "examples" / "minimal_provider.py"


@pytest.fixture
def example():
    spec = importlib.util.spec_from_file_location("minimal_provider", PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def job():
    return {
        "contract": 1,
        "job_id": "j1",
        "provider": "example",
        "op": "fetch",
        "scope": "track",
        "attempt": 1,
        "lease_seconds": 90,
        "target": {"friend_id": 1, "release_id": None, "tracks": [{"track_id": "t/1"}]},
        "source": {"url": "https://example.test/a", "link_kind": "example"},
        "options": {},
        "output": {"dir": "j1-1"},
    }


def test_the_example_passes_the_contract_checks(example, tmp_path, monkeypatch):
    monkeypatch.setattr(fetching, "DOWNLOAD_DIR", str(tmp_path / "scratch"))

    stub = check_fetch(example.make_fetch(example.download), job(), str(tmp_path / "incoming"))

    ((job_id, result),) = stub.results
    assert job_id == "j1" and result["status"] == "completed"
    assert result["files"][0]["path"] == "t_1.mp3"
    assert os.path.isfile(tmp_path / "incoming" / "j1-1" / "t_1.mp3")


def test_its_manifest_and_health_are_valid(example):
    assert example.manifest()["id"] == "example"
    assert example.health() == {"state": "ok"}


def test_main_runs_the_kit_with_its_parts(example, monkeypatch):
    run = MagicMock()
    monkeypatch.setattr(example, "run", run)

    example.main()

    assert run.call_args.args[0] == example.manifest()
