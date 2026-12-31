import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadConfig = vi.hoisted(() => vi.fn());
const GroovenetClientMock = vi.hoisted(() => vi.fn());
vi.mock("@groovenet/client", () => ({ loadConfig, GroovenetClient: GroovenetClientMock }));

import { Command } from "commander";
import type { OrphansResponse } from "@groovenet/client";
import {
  addSystemCommands,
  consoleIO,
  formatOrphans,
  formatTrashList,
  formatTrashResult,
  runOrphans,
  runTrash,
  runTrashOrphans,
} from "./system.js";

const page = <T>(items: T[], total = items.length) => ({ items, total, limit: 10, offset: 0 });
function orphans(patch: Partial<OrphansResponse> = {}): OrphansResponse {
  return {
    running: false,
    last_error: null,
    last_scan: {
      scanned_at: "2026-11-06T12:00:00.000Z",
      duration_ms: 2500,
      orphan_file_count: 3,
      orphan_file_bytes: 2048,
      missing_track_count: 2,
      passed_album_count: 3,
      passed_file_count: 7,
      passed_bytes: 4096,
    },
    files: page([{ path: "a.mp3", size_bytes: 1024, modified_at: "x" }], 3),
    tracks: page(
      [
        {
          track_id: "t",
          username: null,
          title: "Gone",
          artist: "Ghost",
          local_audio_url: "g.mp3",
        },
      ],
      2,
    ),
    passed_albums: page(
      [
        {
          release_id: "R1",
          friend_id: 1,
          title: "Blue",
          artist: "Miles",
          cover_url: null,
          passed_at: null,
          track_count: 2,
          file_count: 3,
          size_bytes: 2048,
          playlist_track_count: 1,
          playlists: ["Friday"],
        },
        {
          release_id: "R2",
          friend_id: 1,
          title: "Kind",
          artist: "Bill",
          cover_url: null,
          passed_at: null,
          track_count: 1,
          file_count: 1,
          size_bytes: 10,
          playlist_track_count: 0,
          playlists: [],
        },
      ],
      3,
    ),
    ...patch,
  };
}
const text = (lines: string[]) => lines.join("\n");

describe("formatOrphans()", () => {
  it("summarises both lists and what is not shown", () => {
    const out = text(formatOrphans(orphans()));
    expect(out).toContain("took 2.5s");
    expect(out).toContain("Files with no track: 3 (2.0 KB)");
    expect(out).toContain("a.mp3");
    expect(out).toContain("… 2 more");
    expect(out).toContain("Tracks pointing at missing files: 2");
    expect(out).toContain("Ghost — Gone");
    expect(out).toContain("… 1 more");
    expect(out).toContain("Audio for passed albums: 3 albums, 7 files (4.0 KB)");
    expect(out).toContain("Miles — Blue");
    expect(out).toContain("in 1 playlist track(s)");
    expect(out).toContain("Bill — Kind");
    expect(out).toContain("… 1 more");
  });

  it("shows no 'more' lines when everything is listed, and a failed scan", () => {
    const out = text(
      formatOrphans(
        orphans({
          last_error: "disk gone",
          files: page([]),
          tracks: page([]),
          passed_albums: page([]),
        }),
      ),
    );
    expect(out).not.toContain("more");
    expect(out).toContain("last scan failed: disk gone");
  });

  it("asks for a scan when there is none", () => {
    expect(text(formatOrphans(orphans({ last_scan: null })))).toContain("Run with --scan");
  });
});

describe("runOrphans()", () => {
  const io = () => ({ log: vi.fn(), write: vi.fn() });

  it("prints the latest result without scanning", async () => {
    const client = {
      getStorageOrphans: vi.fn().mockResolvedValue(orphans()),
      startStorageOrphanScan: vi.fn(),
    };
    const out = io();
    expect(await runOrphans(client, { limit: 5 }, out)).toBe(0);
    expect(client.startStorageOrphanScan).not.toHaveBeenCalled();
    expect(client.getStorageOrphans).toHaveBeenCalledWith({ limit: 5 });
    expect(out.log).toHaveBeenCalled();
  });

  it("--scan starts a scan and polls until it finishes", async () => {
    const client = {
      getStorageOrphans: vi
        .fn()
        .mockResolvedValueOnce(orphans({ running: true }))
        .mockResolvedValueOnce(orphans({ running: true }))
        .mockResolvedValue(orphans()),
      startStorageOrphanScan: vi.fn().mockResolvedValue({ started: true, running: true }),
    };
    await runOrphans(client, { scan: true, pollInterval: 1 }, io());
    expect(client.startStorageOrphanScan).toHaveBeenCalledOnce();
    expect(client.getStorageOrphans).toHaveBeenCalledTimes(3);
  });

  it("--scan polls at one second by default", async () => {
    vi.useFakeTimers();
    try {
      const client = {
        getStorageOrphans: vi
          .fn()
          .mockResolvedValueOnce(orphans({ running: true }))
          .mockResolvedValue(orphans()),
        startStorageOrphanScan: vi.fn().mockResolvedValue({ started: false, running: true }),
      };
      const done = runOrphans(client, { scan: true }, io());
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(client.getStorageOrphans).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("--json prints the raw response", async () => {
    const client = {
      getStorageOrphans: vi.fn().mockResolvedValue(orphans()),
      startStorageOrphanScan: vi.fn(),
    };
    const out = io();
    await runOrphans(client, { json: true }, out);
    expect(JSON.parse(out.write.mock.calls[0][0])).toEqual(orphans());
    expect(out.log).not.toHaveBeenCalled();
  });
});

const result = (patch = {}) => ({
  dry_run: true,
  batch_id: null,
  files: 3,
  size_bytes: 2048,
  albums: 1,
  tracks_unlinked: 2,
  skipped: [{ target: "t2", reason: "in_playlist" as const }],
  ...patch,
});

describe("formatTrashResult()", () => {
  it("says what would move and what was left out, and how to do it", () => {
    const out = text(formatTrashResult(result()));
    expect(out).toContain("Would move to trash: 3 files (2.0 KB), 1 albums, 2 tracks unlinked");
    expect(out).toContain("Add --apply");
    expect(out).toContain("skipped t2: in_playlist");
  });

  it("reports a real move without the hint, and orphans without album counts", () => {
    const out = text(formatTrashResult(result({ dry_run: false, albums: 0, skipped: [] })));
    expect(out).toContain("Moved to trash: 3 files (2.0 KB)");
    expect(out).not.toContain("albums");
    expect(out).not.toContain("--apply");
  });
});

describe("runTrashOrphans()", () => {
  const io = () => ({ log: vi.fn(), write: vi.fn() });

  it("is a dry run unless --apply, for passed albums or unmatched files", async () => {
    const client = { trashStorageOrphans: vi.fn().mockResolvedValue(result()) };
    const out = io();
    expect(await runTrashOrphans(client, { passed: true, all: true }, out)).toBe(0);
    expect(client.trashStorageOrphans).toHaveBeenCalledWith({ all_passed: true, dry_run: true });
    await runTrashOrphans(client, { unmatched: true, all: true, apply: true }, out);
    expect(client.trashStorageOrphans).toHaveBeenLastCalledWith({
      all_unmatched: true,
      dry_run: false,
    });
    expect(out.log).toHaveBeenCalled();
  });

  it("needs a group and --all, and prints JSON when asked", async () => {
    const client = { trashStorageOrphans: vi.fn().mockResolvedValue(result()) };
    const out = io();
    expect(await runTrashOrphans(client, { all: true }, out)).toBe(1);
    expect(await runTrashOrphans(client, { passed: true, unmatched: true, all: true }, out)).toBe(
      1,
    );
    expect(await runTrashOrphans(client, { passed: true }, out)).toBe(1);
    expect(client.trashStorageOrphans).not.toHaveBeenCalled();
    await runTrashOrphans(client, { passed: true, all: true, json: true }, out);
    expect(JSON.parse(out.write.mock.calls[0][0]).files).toBe(3);
  });
});

describe("runTrash()", () => {
  const io = () => ({ log: vi.fn(), write: vi.fn() });
  const list = {
    retention_days: 30,
    file_count: 3,
    size_bytes: 2048,
    batches: [
      {
        id: "20261230T101530Z-abcd",
        created_at: "2026-12-30T10:15:30.000Z",
        file_count: 3,
        size_bytes: 2048,
        orphan_files: 1,
        passed_files: 2,
      },
    ],
  };
  const done = {
    action: "restore" as const,
    files: 3,
    size_bytes: 2048,
    tracks_relinked: 2,
    skipped: [{ path: "a.mp3", reason: "path_taken" as const }],
  };

  it("formats the trash", () => {
    const out = text(formatTrashList(list));
    expect(out).toContain("Trash: 3 files (2.0 KB), purged after 30 days");
    expect(out).toContain("20261230T101530Z-abcd");
  });

  it("lists by default, and only lists restore or empty without --apply", async () => {
    const client = {
      getStorageTrash: vi.fn().mockResolvedValue(list),
      updateStorageTrash: vi.fn(),
    };
    const out = io();
    await runTrash(client, "list", {}, out);
    expect(text(out.log.mock.calls.map((c) => c[0]))).not.toContain("Nothing changed");
    await runTrash(client, "restore", {}, out);
    expect(text(out.log.mock.calls.map((c) => c[0]))).toContain("Add --apply to restore the trash");
    expect(client.updateStorageTrash).not.toHaveBeenCalled();
    await runTrash(client, "empty", { json: true }, out);
    expect(JSON.parse(out.write.mock.calls[0][0]).file_count).toBe(3);
  });

  it("restores a batch, or empties, with --apply", async () => {
    const client = {
      getStorageTrash: vi.fn(),
      updateStorageTrash: vi.fn().mockResolvedValue(done),
    };
    const out = io();
    await runTrash(client, "restore", { apply: true, batch: "b1" }, out);
    expect(client.updateStorageTrash).toHaveBeenCalledWith({ action: "restore", batch_id: "b1" });
    expect(text(out.log.mock.calls.map((c) => c[0]))).toContain(
      "Restored 3 files (2.0 KB), 2 tracks linked again",
    );
    expect(text(out.log.mock.calls.map((c) => c[0]))).toContain("skipped a.mp3: path_taken");
    client.updateStorageTrash.mockResolvedValue({
      ...done,
      action: "empty",
      tracks_relinked: 0,
      skipped: [],
    });
    const out2 = io();
    await runTrash(client, "empty", { apply: true }, out2);
    expect(client.updateStorageTrash).toHaveBeenLastCalledWith({ action: "empty" });
    expect(out2.log).toHaveBeenCalledWith("Removed 3 files (2.0 KB)");
    const out3 = io();
    await runTrash(client, "empty", { apply: true, json: true }, out3);
    expect(out3.write).toHaveBeenCalled();
  });
});

describe("consoleIO", () => {
  afterEach(() => vi.restoreAllMocks());
  it("writes to the console and stdout", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    consoleIO.log("hi");
    consoleIO.write("raw");
    expect(log).toHaveBeenCalledWith("hi");
    expect(write).toHaveBeenCalledWith("raw");
  });
});

describe("addSystemCommands()", () => {
  const getStorageOrphans = vi.fn();
  const startStorageOrphanScan = vi.fn();
  const trashStorageOrphans = vi.fn();
  const getStorageTrash = vi.fn();
  const updateStorageTrash = vi.fn();

  beforeEach(() => {
    getStorageOrphans.mockReset().mockResolvedValue(orphans());
    startStorageOrphanScan.mockReset().mockResolvedValue({ started: true, running: true });
    loadConfig.mockReturnValue({ api_base: "http://localhost:3000/api" });
    GroovenetClientMock.mockImplementation(function () {
      return {
        getStorageOrphans,
        startStorageOrphanScan,
        trashStorageOrphans,
        getStorageTrash,
        updateStorageTrash,
      };
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  function parse(...args: string[]) {
    const program = new Command();
    program.exitOverride();
    addSystemCommands(program);
    return program.parseAsync(["node", "groovenet", "system", ...args]);
  }

  it("lists orphans with the default page size", async () => {
    await parse("orphans");
    expect(getStorageOrphans).toHaveBeenCalledWith({ limit: 10 });
    expect(startStorageOrphanScan).not.toHaveBeenCalled();
  });

  it("scans first with --scan", async () => {
    await parse("orphans", "--scan", "--limit", "3", "--poll-interval", "1");
    expect(startStorageOrphanScan).toHaveBeenCalled();
    expect(getStorageOrphans).toHaveBeenCalledWith({ limit: 3 });
  });

  it("moves a group to the trash with --trash, as a dry run by default", async () => {
    trashStorageOrphans.mockResolvedValue(result());
    await parse("orphans", "--trash", "--passed", "--all");
    expect(trashStorageOrphans).toHaveBeenCalledWith({ all_passed: true, dry_run: true });
    await parse("orphans", "--trash", "--unmatched", "--all", "--apply");
    expect(trashStorageOrphans).toHaveBeenLastCalledWith({ all_unmatched: true, dry_run: false });
    expect(getStorageOrphans).not.toHaveBeenCalled();
  });

  it("lists, restores and empties the trash, and rejects an unknown action", async () => {
    getStorageTrash.mockResolvedValue({
      retention_days: 30,
      file_count: 0,
      size_bytes: 0,
      batches: [],
    });
    updateStorageTrash.mockResolvedValue({
      action: "restore",
      files: 0,
      size_bytes: 0,
      tracks_relinked: 0,
      skipped: [],
    });
    await parse("trash");
    expect(getStorageTrash).toHaveBeenCalledTimes(1);
    await parse("trash", "restore", "b1", "--apply");
    expect(updateStorageTrash).toHaveBeenCalledWith({ action: "restore", batch_id: "b1" });
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    await parse("trash", "burn");
    expect(process.stderr.write).toHaveBeenCalledWith(
      expect.stringContaining("Unknown trash action"),
    );
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("reports a trash failure, Error or not", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    getStorageTrash.mockRejectedValue(new Error("down"));
    await parse("trash");
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining("down"));
    trashStorageOrphans.mockRejectedValue("plain");
    await parse("orphans", "--trash", "--passed", "--all");
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining("plain"));
    getStorageTrash.mockRejectedValue("text");
    await parse("trash");
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("reports an error and exits 1", async () => {
    getStorageOrphans.mockRejectedValue(new Error("unreachable"));
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    await parse("orphans");
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining("unreachable"));
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("reports a non-Error failure", async () => {
    getStorageOrphans.mockRejectedValue("plain");
    vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    await parse("orphans");
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining("plain"));
  });
});
