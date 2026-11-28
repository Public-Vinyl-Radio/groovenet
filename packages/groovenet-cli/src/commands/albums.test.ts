import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadConfig: vi.fn(),
  client: {
    searchAlbums: vi.fn(),
    deleteAlbum: vi.fn(),
    getAlbumAbout: vi.fn(),
    startAlbumAboutBackfill: vi.fn(),
    getAlbumAboutBackfillRun: vi.fn(),
  },
  Client: vi.fn(),
}));

vi.mock("@groovenet/client", () => ({
  loadConfig: mocks.loadConfig,
  GroovenetClient: mocks.Client,
}));
vi.mock("../output.js", () => ({
  printJson: vi.fn(),
  printSuccess: vi.fn(),
  printError: vi.fn(),
  printTracks: vi.fn(),
}));

import { Command } from "commander";
import { printError, printSuccess } from "../output.js";
import { addAlbumsCommands, runDeleteAlbum } from "./albums.js";

function run(...args: string[]) {
  const program = new Command().exitOverride();
  addAlbumsCommands(program);
  return program.parseAsync(["node", "test", "albums", "list", ...args]);
}

function runDelete(...args: string[]) {
  const program = new Command().exitOverride();
  addAlbumsCommands(program);
  return program.parseAsync(["node", "test", "albums", "delete", ...args]);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadConfig.mockReturnValue({ api_base: "http://example.test/api", default_friend_id: 1 });
  mocks.Client.mockImplementation(function () {
    return mocks.client;
  });
  mocks.client.searchAlbums.mockResolvedValue({ hits: [], estimatedTotalHits: 0 });
  mocks.client.deleteAlbum.mockResolvedValue({ success: true });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("albums list --genre (#375)", () => {
  it("collects repeated genres", async () => {
    await run("--genre", "latin", "--genre", "jazz");
    expect(mocks.client.searchAlbums).toHaveBeenCalledWith(
      expect.objectContaining({ q: "", genre: ["latin", "jazz"] }),
    );
  });

  it("sends no genre without the option", async () => {
    await run("blue");
    expect(mocks.client.searchAlbums).toHaveBeenCalledWith(
      expect.objectContaining({ q: "blue", genre: undefined }),
    );
  });
});

describe("runDeleteAlbum (#511)", () => {
  it("deletes without asking when --yes is passed", async () => {
    const ask = vi.fn();
    await runDeleteAlbum(mocks.client, "r1", { friendId: 2, yes: true }, false, ask);

    expect(ask).not.toHaveBeenCalled();
    expect(mocks.client.deleteAlbum).toHaveBeenCalledWith("r1", 2);
    expect(printSuccess).toHaveBeenCalledWith(expect.stringContaining("r1"));
  });

  it("falls back to the configured default friend id", async () => {
    await runDeleteAlbum(mocks.client, "r1", { yes: true }, false, vi.fn());
    expect(mocks.client.deleteAlbum).toHaveBeenCalledWith("r1", 1);
  });

  it("asks for confirmation, mentioning the Discogs resurrection caveat, and deletes on yes", async () => {
    const ask = vi.fn().mockResolvedValue("y");
    await runDeleteAlbum(mocks.client, "r1", { friendId: 2 }, true, ask);

    expect(ask).toHaveBeenCalledWith(expect.stringMatching(/Discogs/));
    expect(mocks.client.deleteAlbum).toHaveBeenCalledWith("r1", 2);
  });

  it("accepts a full 'yes' answer too", async () => {
    const ask = vi.fn().mockResolvedValue("Yes");
    await runDeleteAlbum(mocks.client, "r1", { friendId: 2 }, true, ask);
    expect(mocks.client.deleteAlbum).toHaveBeenCalledWith("r1", 2);
  });

  it("does nothing when the answer isn't yes", async () => {
    const ask = vi.fn().mockResolvedValue("n");
    await runDeleteAlbum(mocks.client, "r1", { friendId: 2 }, true, ask);

    expect(mocks.client.deleteAlbum).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("Not deleted."));
  });

  it("refuses to guess without a terminal to ask on", async () => {
    await expect(
      runDeleteAlbum(mocks.client, "r1", { friendId: 2 }, false, vi.fn()),
    ).rejects.toThrow(/--yes/);
    expect(mocks.client.deleteAlbum).not.toHaveBeenCalled();
  });
});

describe("albums delete command wiring", () => {
  it("passes --friend-id and --yes through to the client", async () => {
    await runDelete("r1", "--friend-id", "9", "--yes");
    expect(mocks.client.deleteAlbum).toHaveBeenCalledWith("r1", 9);
  });

  it("prints and exits 1 when the client rejects", async () => {
    mocks.client.deleteAlbum.mockRejectedValue(new Error("boom"));
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);

    await runDelete("r1", "--yes");

    expect(printError).toHaveBeenCalledWith("boom");
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it("falls back to a generic message when a non-Error is thrown", async () => {
    mocks.client.deleteAlbum.mockRejectedValue("boom");
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);

    await runDelete("r1", "--yes");

    expect(printError).toHaveBeenCalledWith("boom");
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});

describe("albums about / about-backfill (#1331)", () => {
  const parse = (...args: string[]) => {
    const program = new Command().exitOverride();
    addAlbumsCommands(program);
    return program.parseAsync(["node", "test", "albums", ...args]);
  };
  const exit = () => vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);

  it("reads one album's facts for the default library", async () => {
    mocks.client.getAlbumAbout.mockResolvedValue({ parsed: false });
    await parse("about", "123");
    expect(mocks.client.getAlbumAbout).toHaveBeenCalledWith("123", 1);
    await parse("about", "123", "--friend-id", "6", "--json");
    expect(mocks.client.getAlbumAbout).toHaveBeenLastCalledWith("123", 6);
  });

  it("starts a backfill with its flags and sets the exit code", async () => {
    const done = {
      run_id: "r",
      complete: true,
      failed: 0,
      masters: { failed: 0, skipped: "disabled" },
    };
    mocks.client.startAlbumAboutBackfill.mockResolvedValue(done);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await parse(
      "about-backfill",
      "--friend-id",
      "6",
      "--force",
      "--no-masters",
      "--master-limit",
      "3",
      "--no-wait",
    );
    expect(mocks.client.startAlbumAboutBackfill).toHaveBeenCalledWith({
      friend_id: 6,
      force: true,
      masters: false,
      master_limit: 3,
    });
    expect(process.exitCode ?? 0).toBe(0);
  });

  it("prints errors and exits 1", async () => {
    const quit = exit();
    mocks.client.getAlbumAbout.mockRejectedValue(new Error("nope"));
    await parse("about", "1");
    mocks.client.startAlbumAboutBackfill.mockRejectedValue("odd");
    await parse("about-backfill");
    mocks.client.getAlbumAbout.mockRejectedValue("odd");
    await parse("about", "1");
    mocks.client.startAlbumAboutBackfill.mockRejectedValue(new Error("down"));
    await parse("about-backfill");
    expect(printError).toHaveBeenCalledWith("nope");
    expect(printError).toHaveBeenCalledWith("down");
    expect(printError).toHaveBeenCalledWith("odd");
    expect(quit).toHaveBeenCalledWith(1);
  });
});
