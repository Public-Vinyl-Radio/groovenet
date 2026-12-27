"""The watch-folder scanner: stability, offers, copies and the originals (#1679)."""

import hashlib
import os
from unittest.mock import MagicMock

import pytest
from groovenet_client.client import GroovenetApiError
from providers.watch_folder import __main__ as main_module
from providers.watch_folder import manifest as manifest_module
from providers.watch_folder import scanner as scanner_module
from providers.watch_folder.scanner import RECHECK_SECONDS, Scanner, sha256_of

TAGS = {"title": "Song", "artist": "Band"}


@pytest.fixture(autouse=True)
def probe_everything(monkeypatch):
    monkeypatch.setattr(scanner_module, "probe", lambda path: (TAGS, 120.0, "flac"))


@pytest.fixture
def folders(tmp_path):
    root, incoming = tmp_path / "import", tmp_path / "incoming"
    root.mkdir()
    incoming.mkdir()
    return root, incoming


@pytest.fixture
def client():
    mock = MagicMock()
    mock.offer_files.side_effect = lambda _id, body, **_k: {
        "offers": [{"sha256": f["sha256"], "status": "accepted"} for f in body["files"]]
    }
    mock.next_import_offers.return_value = {"scan_requested": False, "accepted": []}
    mock.report_import_result.return_value = {"outcome": "completed"}
    return mock


def make(folders, client, **kwargs):
    root, incoming = folders
    return Scanner(root=str(root), incoming=str(incoming), client=client, **kwargs)


def write(root, name, data=b"audio"):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def test_a_file_is_offered_only_after_two_scans_that_agree(folders, client):
    root, _ = folders
    write(root, "a.flac")
    scanner = make(folders, client)

    assert scanner.scan() == 0
    client.offer_files.assert_not_called()
    assert scanner.scan() == 1
    body = client.offer_files.call_args.args[1]
    assert body["contract"] == 1
    assert body["files"][0] | {"sha256": "x"} == {
        "sha256": "x",
        "path": "a.flac",
        "size_bytes": 5,
        "duration_seconds": 120.0,
        "format": "flac",
        "tags": TAGS,
    }
    assert body["files"][0]["sha256"] == hashlib.sha256(b"audio").hexdigest()


def test_a_file_still_being_written_waits(folders, client):
    root, _ = folders
    path = write(root, "a.flac", b"part")
    scanner = make(folders, client)
    scanner.scan()
    path.write_bytes(b"partial rip")
    assert scanner.scan() == 0
    assert scanner.scan() == 1


def test_a_second_scan_offers_nothing(folders, client):
    root, _ = folders
    write(root, "a.flac")
    scanner = make(folders, client)
    scanner.scan()
    scanner.scan()
    assert scanner.scan() == 0
    assert client.offer_files.call_count == 1


def test_a_changed_file_is_offered_again(folders, client):
    root, _ = folders
    path = write(root, "a.flac")
    scanner = make(folders, client)
    scanner.scan()
    scanner.scan()
    path.write_bytes(b"a longer replacement")
    scanner.scan()
    assert scanner.scan() == 1


def test_only_audio_outside_hidden_names_and_symlinks_is_considered(folders, client):
    root, _ = folders
    write(root, "cover.jpg")
    write(root, ".hidden.flac")
    write(root, ".trash/old.flac")
    write(root, "empty.flac", b"")
    write(root, "album/01.MP3")
    (root / "link.flac").symlink_to(root / "album" / "01.MP3")
    scanner = make(folders, client)
    scanner.scan()
    assert scanner.scan() == 1
    assert client.offer_files.call_args.args[1]["files"][0]["path"] == os.path.join("album", "01.MP3")


def test_a_vanishing_file_is_skipped(folders, client, monkeypatch):
    root, _ = folders
    write(root, "a.flac")
    scanner = make(folders, client)
    scanner.scan()
    monkeypatch.setattr(scanner_module.os, "stat", MagicMock(side_effect=OSError("gone")))
    assert list(scanner.walk()) == []


def test_a_file_that_is_not_audio_is_not_offered_or_probed_again(folders, client, monkeypatch):
    root, _ = folders
    write(root, "a.flac")
    probe = MagicMock(return_value=None)
    monkeypatch.setattr(scanner_module, "probe", probe)
    scanner = make(folders, client)
    scanner.scan()
    assert scanner.scan() == 0
    scanner.scan()
    assert probe.call_count == 1
    client.offer_files.assert_not_called()


def test_an_unreadable_file_waits_for_the_next_scan(folders, client, monkeypatch):
    root, _ = folders
    write(root, "a.flac")
    monkeypatch.setattr(scanner_module, "sha256_of", MagicMock(side_effect=OSError("denied")))
    scanner = make(folders, client)
    scanner.scan()
    assert scanner.scan() == 0
    client.offer_files.assert_not_called()


def test_unchanged_files_are_not_hashed_twice(folders, client, monkeypatch):
    root, _ = folders
    path = write(root, "a.flac")
    scanner = make(folders, client)
    signature = (5, path.stat().st_mtime_ns)
    spy = MagicMock(side_effect=sha256_of)
    monkeypatch.setattr(scanner_module, "sha256_of", spy)
    scanner.describe(str(path), signature)
    scanner.describe(str(path), signature)
    assert spy.call_count == 1


def test_a_failed_offer_is_retried_next_scan(folders, client):
    root, _ = folders
    write(root, "a.flac")
    client.offer_files.side_effect = [RuntimeError("app down"), {"offers": []}]
    scanner = make(folders, client)
    scanner.scan()
    scanner.scan()
    assert scanner.scan() == 1
    assert client.offer_files.call_count == 2


def test_offers_go_in_batches(folders, client, monkeypatch):
    root, _ = folders
    monkeypatch.setattr(scanner_module, "OFFER_BATCH", 2)
    for i in range(5):
        write(root, f"{i}.flac", bytes([i]))
    scanner = make(folders, client)
    scanner.scan()
    scanner.scan()
    assert [len(c.args[1]["files"]) for c in client.offer_files.call_args_list] == [2, 2, 1]


def test_a_missing_folder_makes_the_provider_down(folders, client, tmp_path):
    scanner = Scanner(root=str(tmp_path / "nope"), incoming=str(tmp_path), client=client)
    assert scanner.scan() == 0
    assert manifest_module.health()["state"] == "down"
    scanner.root = str(folders[0])
    scanner.scan()
    assert manifest_module.health() == {"state": "ok"}


# ── copying ────────────────────────────────────────────────────────────────


def accepted(root, name="a.flac", sha=None, offer_id=7):
    sha = sha or hashlib.sha256((root / name).read_bytes()).hexdigest()
    return {"offer_id": offer_id, "sha256": sha, "path": name, "output_dir": f"offer-{offer_id}"}


def test_an_accepted_file_is_copied_and_the_original_stays(folders, client):
    root, incoming = folders
    original = write(root, "album/a.flac", b"original bytes")
    scanner = make(folders, client)

    result = scanner.copy_offer(accepted(root, os.path.join("album", "a.flac")))

    assert result["status"] == "completed"
    assert result["files"][0]["path"] == "a.flac" and result["files"][0]["format"] == "flac"
    assert result["files"][0]["bytes"] == len(b"original bytes")
    assert (incoming / "offer-7" / "a.flac").read_bytes() == b"original bytes"
    assert original.read_bytes() == b"original bytes"
    assert not list((incoming / "offer-7").glob(".*part"))


def test_a_file_that_changed_since_it_was_offered_is_refused(folders, client):
    root, incoming = folders
    path = write(root, "a.flac")
    scanner = make(folders, client)
    offer = accepted(root)
    path.write_bytes(b"something else")
    scanner.offered[str(path)] = (1, 1)

    result = scanner.copy_offer(offer)

    assert result["status"] == "failed" and result["error"]["code"] == "source_changed"
    assert not (incoming / "offer-7" / "a.flac").exists()
    assert str(path) not in scanner.offered


def test_a_file_gone_from_the_folder_fails_not_found(folders, client):
    root, _ = folders
    result = make(folders, client).copy_offer(
        {"offer_id": 1, "sha256": "0" * 64, "path": "gone.flac", "output_dir": "o"}
    )
    assert result["error"]["code"] == "not_found"


def test_a_path_outside_the_folder_is_never_read(folders, client, tmp_path):
    (tmp_path / "secret.flac").write_bytes(b"secret")
    result = make(folders, client).copy_offer(
        {"offer_id": 1, "sha256": "0" * 64, "path": "../secret.flac", "output_dir": "o"}
    )
    assert result["error"]["code"] == "not_found"


def test_a_copy_that_cannot_be_written_fails_internal(folders, client, monkeypatch):
    root, _ = folders
    write(root, "a.flac")
    monkeypatch.setattr(scanner_module.shutil, "copyfile", MagicMock(side_effect=OSError("disk full")))
    assert make(folders, client).copy_offer(accepted(root))["error"]["code"] == "internal"


def test_copy_accepted_reports_each_result_and_survives_the_app(folders, client):
    root, _ = folders
    write(root, "a.flac")
    write(root, "b.flac", b"b")
    client.report_import_result.side_effect = [GroovenetApiError(409, "late"), RuntimeError("down")]
    make(folders, client).copy_accepted([accepted(root, "a.flac", offer_id=1), accepted(root, "b.flac", offer_id=2)])
    assert [c.args[1] for c in client.report_import_result.call_args_list] == [1, 2]


# ── the loop's step ─────────────────────────────────────────────────────────


def test_tick_scans_when_due_and_not_before(folders, client):
    now = [1000.0]
    scanner = make(folders, client, scan_seconds=300, clock=lambda: now[0])
    scanner.tick()
    assert scanner.last_scan == 1000.0
    now[0] += 100
    scanner.tick()
    assert scanner.last_scan == 1000.0
    now[0] += 200
    scanner.tick()
    assert scanner.last_scan == 1300.0


def test_tick_copies_accepted_offers(folders, client):
    root, incoming = folders
    write(root, "a.flac")
    client.next_import_offers.return_value = {"scan_requested": False, "accepted": [accepted(root)]}
    make(folders, client, scan_seconds=1e9, clock=lambda: 0.0).tick()
    assert (incoming / "offer-7" / "a.flac").exists()
    client.report_import_result.assert_called_once()


def test_scan_now_looks_twice_so_a_settled_file_is_offered(folders, client):
    root, _ = folders
    write(root, "a.flac")
    client.next_import_offers.return_value = {"scan_requested": True, "accepted": []}
    sleeps = []
    scanner = make(folders, client, scan_seconds=1e9, clock=lambda: 0.0, sleep=sleeps.append)
    scanner.tick()
    assert sleeps == [RECHECK_SECONDS]
    assert client.offer_files.call_count == 1


def test_tick_still_scans_when_the_app_cannot_be_asked(folders, client):
    client.next_import_offers.side_effect = RuntimeError("down")
    scanner = make(folders, client)
    scanner.tick()
    assert scanner.last_scan != float("-inf")


# ── entrypoint ──────────────────────────────────────────────────────────────


def test_the_manifest_is_an_import_provider():
    manifest = manifest_module.manifest()
    assert manifest["id"] == "watch-folder" and manifest["kind"] == "import"


def test_fetch_refuses_every_job():
    with pytest.raises(main_module.FetchFailed):
        main_module.fetch({}, None)


@pytest.mark.parametrize("value,expected", [(None, 300), ("60", 60), ("1", 10), ("soon", 300)])
def test_scan_seconds(monkeypatch, value, expected):
    if value is None:
        monkeypatch.delenv("IMPORT_SCAN_SECONDS", raising=False)
    else:
        monkeypatch.setenv("IMPORT_SCAN_SECONDS", value)
    assert main_module.scan_seconds() == expected


def test_main_runs_the_kit_with_the_scanner_as_its_tick(monkeypatch, tmp_path):
    run = MagicMock()
    monkeypatch.setattr(main_module, "run", run)
    monkeypatch.setattr(main_module, "init_sentry", lambda _service: None)
    monkeypatch.setenv("IMPORT_DIR", str(tmp_path))
    main_module.main()
    args, kwargs = run.call_args
    assert args[0]["id"] == "watch-folder" and args[1] is main_module.fetch
    assert kwargs["tick"].__self__.root == str(tmp_path)
