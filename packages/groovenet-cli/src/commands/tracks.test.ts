import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadConfig: vi.fn(),
  client: { searchTracks: vi.fn() },
  Client: vi.fn(),
  printTracks: vi.fn(),
  printJson: vi.fn(),
  printError: vi.fn(),
}));

vi.mock("@groovenet/client", () => ({
  loadConfig: mocks.loadConfig,
  GroovenetClient: mocks.Client,
}));
vi.mock("../output.js", () => ({
  printTracks: mocks.printTracks,
  printTrack: vi.fn(),
  printJson: mocks.printJson,
  printSuccess: vi.fn(),
  printError: mocks.printError,
}));

import { Command } from "commander";
import { addTracksCommands } from "./tracks.js";

const result = (extra: Record<string, unknown> = {}) => ({
  tracks: [{ track_id: "t1" }],
  estimatedTotalHits: 1,
  offset: 0,
  limit: 20,
  processingTimeMs: 3,
  ...extra,
});

function run(...args: string[]) {
  const program = new Command().exitOverride();
  addTracksCommands(program);
  return program.parseAsync(["node", "test", "tracks", "search", ...args]);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadConfig.mockReturnValue({ api_base: "http://example.test/api" });
  mocks.Client.mockImplementation(function () {
    return mocks.client;
  });
  mocks.client.searchTracks.mockResolvedValue(result());
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("tracks search --mode", () => {
  it("forwards the mode", async () => {
    await run("dusty 70s cumbia", "--mode", "semantic", "--limit", "10");
    expect(mocks.client.searchTracks).toHaveBeenCalledWith({
      query: "dusty 70s cumbia",
      limit: 10,
      mode: "semantic",
      filters: undefined,
    });
    expect(mocks.printTracks).toHaveBeenCalledWith([{ track_id: "t1" }], false);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("leaves the mode unset by default", async () => {
    await run("blue", "--json");
    expect(mocks.client.searchTracks).toHaveBeenCalledWith(
      expect.objectContaining({ mode: undefined }),
    );
    expect(mocks.printJson).toHaveBeenCalledWith(result());
  });

  it("warns when hybrid fell back to keyword results", async () => {
    mocks.client.searchTracks.mockResolvedValue(result({ mode: "hybrid", degraded: true }));
    await run("x", "--mode", "hybrid");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("keyword results only"));
  });

  it("rejects an unknown mode before calling the API", async () => {
    await expect(run("x", "--mode", "vibes")).rejects.toThrow(/lexical, semantic, hybrid/);
    expect(mocks.client.searchTracks).not.toHaveBeenCalled();
  });
});

describe("tracks search --friend-id and --has-audio (#1327)", () => {
  it("searches the configured default friend when --friend-id is not given", async () => {
    mocks.loadConfig.mockReturnValue({ api_base: "http://example.test/api", default_friend_id: 6 });
    await run("blue");
    expect(mocks.client.searchTracks).toHaveBeenCalledWith(
      expect.objectContaining({ filters: { friend_id: 6 } }),
    );
  });

  it("lets --friend-id override the default", async () => {
    mocks.loadConfig.mockReturnValue({ api_base: "http://example.test/api", default_friend_id: 6 });
    await run("blue", "--friend-id", "2");
    expect(mocks.client.searchTracks).toHaveBeenCalledWith(
      expect.objectContaining({ filters: { friend_id: 2 } }),
    );
  });

  it("searches every friend with --all-friends, and with no default configured", async () => {
    mocks.loadConfig.mockReturnValue({ api_base: "http://example.test/api", default_friend_id: 6 });
    await run("blue", "--all-friends");
    mocks.loadConfig.mockReturnValue({ api_base: "http://example.test/api" });
    await run("blue");
    expect(mocks.client.searchTracks.mock.calls.map(([query]) => query.filters)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("refuses --friend-id with --all-friends before calling the API", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    await run("blue", "--friend-id", "2", "--all-friends");
    expect(mocks.printError).toHaveBeenCalledWith("Choose --friend-id or --all-friends, not both");
    expect(mocks.client.searchTracks).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("asks the server for playable tracks only with --has-audio", async () => {
    await run("blue", "--has-audio");
    await run("blue");
    expect(mocks.client.searchTracks.mock.calls[0]![0].filters).toEqual({ has_audio: true });
    expect(mocks.client.searchTracks.mock.calls[1]![0].filters).toBeUndefined();
  });
});

describe("tracks search filters (#412)", () => {
  it("forwards BPM, key and minimum rating", async () => {
    await run(
      "house",
      "--bpm-min",
      "120",
      "--bpm-max",
      "126.5",
      "--key",
      "A minor",
      "--rating",
      "4",
    );
    expect(mocks.client.searchTracks).toHaveBeenCalledWith({
      query: "house",
      limit: 20,
      mode: undefined,
      filters: { bpm_min: 120, bpm_max: 126.5, key: "A minor", star_rating: 4 },
    });
  });

  it("forwards a year range on the album's original year (#1338)", async () => {
    await run("cumbia", "--year-min", "1960", "--year-max", "1969");
    expect(mocks.client.searchTracks.mock.calls[0]![0].filters).toMatchObject({
      year_min: 1960,
      year_max: 1969,
    });
  });

  it("rejects a non-numeric rating before calling the API", async () => {
    await expect(run("x", "--rating", "abc")).rejects.toThrow(/expected a number/);
    expect(mocks.client.searchTracks).not.toHaveBeenCalled();
  });
});

describe("tracks search --genre (#375)", () => {
  it("collects repeated genres and allows no query", async () => {
    await run("--genre", "cumbia", "--genre", "salsa");
    expect(mocks.client.searchTracks).toHaveBeenCalledWith({
      query: "",
      limit: 20,
      mode: undefined,
      filters: { genre: ["cumbia", "salsa"] },
    });
  });
});
