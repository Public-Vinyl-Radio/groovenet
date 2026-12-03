import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  makeClient: vi.fn(),
  resolveFriendId: vi.fn(),
  printError: vi.fn(),
}));
vi.mock("./fingerprintLibrary.js", () => ({
  makeClient: m.makeClient,
  consoleIO: { log: vi.fn(), write: vi.fn() },
}));
vi.mock("./genres.js", () => ({ resolveFriendId: m.resolveFriendId }));
vi.mock("../output.js", () => ({ printError: m.printError }));
import { Command } from "commander";
import type { AlbumContext } from "@groovenet/client";
import {
  addAlbumContextCommands,
  formatAlbumContext,
  formatAlbumContextRun,
  runAlbumContext,
  runAlbumContextBackfill,
} from "./albumsContext.js";

const run = {
  run_id: "r",
  total: 10,
  processed: 9,
  matched: 6,
  unconfirmed: 2,
  no_match: 1,
  with_summary: 5,
  skipped_no_artist: 4,
  failed: 1,
  requests: 23,
  errors: ["master 1: boom"],
  complete: true,
};
const context: AlbumContext = {
  release_id: "1065960",
  friend_id: 6,
  key: { kind: "master", id: 31598 },
  status: "matched",
  fetched_at: "2026-12-02T00:00:00.000Z",
  wikipedia: {
    lang: "en",
    title: "Abraxas (album)",
    description: null,
    extract: "Abraxas is the second studio album by Santana.",
    article_url: "https://en.wikipedia.org/wiki/Abraxas_(album)",
    revision_id: 1382784499,
    license: "CC BY-SA 4.0",
    license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
    hidden: true,
    fetched_at: null,
  },
  external_ids: [
    {
      source: "wikidata",
      external_id: "Q284798",
      url: "https://www.wikidata.org/wiki/Q284798",
      match_method: "discogs_master",
      confidence: 1,
      confident: true,
    },
    {
      source: "musicbrainz",
      external_id: "x",
      url: null,
      match_method: "title",
      confidence: 0.4,
      confident: false,
    },
    {
      source: "wikipedia",
      external_id: "en:Abraxas (album)",
      url: null,
      match_method: "wikidata",
      confidence: 1,
      confident: true,
    },
  ],
  bandcamp: [{ name: "Santana", slug: "santana", url: "https://santana.bandcamp.com/" }],
};
const io = { log: vi.fn(), write: vi.fn() };
const client = {
  startAlbumContextBackfill: vi.fn(),
  getAlbumContextBackfillRun: vi.fn(),
  getAlbumContext: vi.fn(),
};
beforeEach(() => {
  vi.resetAllMocks();
  client.startAlbumContextBackfill.mockResolvedValue(run);
  client.getAlbumContextBackfillRun.mockResolvedValue(run);
  client.getAlbumContext.mockResolvedValue(context);
  m.resolveFriendId.mockReturnValue(6);
  m.makeClient.mockReturnValue(client);
});
afterEach(() => {
  vi.useRealTimers();
  process.exitCode = 0;
});

describe("albums context-backfill", () => {
  it("formats counts and runs a bounded scope", async () => {
    expect(formatAlbumContextRun(run)).toBe(
      "9 of 10 processed: 6 matched, 2 unconfirmed, 1 no match, 1 failed; summaries 5; 4 waiting for their artist's Wikidata match; 23 requests",
    );
    expect(await runAlbumContextBackfill(client, { limit: 10 }, io)).toBe(1);
    expect(client.startAlbumContextBackfill).toHaveBeenCalledWith({ friend_id: 6, limit: 10 });
    expect(io.log).toHaveBeenCalledWith("master 1: boom");
  });
  it("prints JSON, unscoped, and polls or not", async () => {
    m.resolveFriendId.mockReturnValue(undefined);
    client.startAlbumContextBackfill.mockResolvedValue({ ...run, failed: 0 });
    expect(await runAlbumContextBackfill(client, { json: true }, io)).toBe(0);
    expect(client.startAlbumContextBackfill).toHaveBeenCalledWith({});
    expect(JSON.parse(io.write.mock.calls[0][0])).toMatchObject({ run_id: "r" });
    vi.useFakeTimers();
    client.startAlbumContextBackfill.mockResolvedValue({ ...run, complete: false });
    const result = runAlbumContextBackfill(client, { pollInterval: 10 }, io);
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe(1);
    expect(client.getAlbumContextBackfillRun).toHaveBeenCalledWith("r");
    client.getAlbumContextBackfillRun.mockClear();
    await runAlbumContextBackfill(client, { wait: false }, io);
    expect(client.getAlbumContextBackfillRun).not.toHaveBeenCalled();
    const result2 = runAlbumContextBackfill(client, {}, io);
    await vi.advanceTimersByTimeAsync(2000);
    await result2;
  });
  it("refreshes one album only within a library", async () => {
    await runAlbumContextBackfill(client, { album: "737224", wait: false }, io);
    expect(client.startAlbumContextBackfill).toHaveBeenCalledWith({
      friend_id: 6,
      release_id: "737224",
    });
    m.resolveFriendId.mockReturnValue(undefined);
    await expect(runAlbumContextBackfill(client, { album: "737224" }, io)).rejects.toThrow(
      "--album needs a library",
    );
  });
  it("wires the command and reports failures", async () => {
    const parse = (args: string[]) => {
      const cmd = new Command();
      addAlbumContextCommands(cmd);
      return cmd.parseAsync(["node", "groovenet", "context-backfill", ...args]);
    };
    await parse(["--friend-id", "6", "--limit", "10", "--album", "1", "--no-wait", "--json"]);
    expect(client.startAlbumContextBackfill).toHaveBeenLastCalledWith({
      friend_id: 6,
      limit: 10,
      release_id: "1",
    });
    expect(process.exitCode).toBe(1);
    client.startAlbumContextBackfill.mockRejectedValueOnce(new Error("Open data sources are off"));
    await parse([]);
    expect(m.printError).toHaveBeenCalledWith("Open data sources are off");
    client.startAlbumContextBackfill.mockRejectedValueOnce("failed");
    await parse([]);
    expect(m.printError).toHaveBeenCalledWith("failed");
  });
});

describe("albums context", () => {
  it("lists the summary, every ID with hints marked, and Bandcamp", () => {
    expect(formatAlbumContext(context)).toEqual([
      "Match: matched (master 31598)",
      "From Wikipedia (hidden): https://en.wikipedia.org/wiki/Abraxas_(album) (revision 1382784499, CC BY-SA 4.0)",
      "  Abraxas is the second studio album by Santana.",
      "Wikidata: Q284798 (discogs_master, 1)",
      "MusicBrainz: x (title, 0.4, unconfirmed hint)",
      "Wikipedia: en:Abraxas (album) (wikidata, 1)",
      "Santana on Bandcamp: https://santana.bandcamp.com/",
    ]);
    expect(
      formatAlbumContext({
        ...context,
        wikipedia: { ...context.wikipedia!, hidden: false },
        external_ids: [],
        bandcamp: [],
      })[1],
    ).toMatch(/^From Wikipedia: /);
  });
  it("says when an album was never matched or cannot be", () => {
    const bare = { ...context, wikipedia: null, external_ids: [], bandcamp: [] };
    expect(formatAlbumContext({ ...bare, status: null })).toEqual([
      "Not matched yet: run `groovenet albums context-backfill`.",
    ]);
    expect(formatAlbumContext({ ...bare, key: null, status: null })).toEqual([
      "No Discogs master or release to match on (run `albums about-backfill`).",
    ]);
  });
  it("prints text or JSON and wires the command", async () => {
    expect(await runAlbumContext(client, "1065960", { friendId: 6 }, io)).toBe(0);
    expect(io.log).toHaveBeenCalledWith("Match: matched (master 31598)");
    await runAlbumContext(client, "1065960", { friendId: 6, json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0])).toMatchObject({ release_id: "1065960" });
    const parse = (args: string[]) => {
      const cmd = new Command();
      addAlbumContextCommands(cmd);
      return cmd.parseAsync(["node", "groovenet", "context", ...args]);
    };
    await parse(["1065960", "--friend-id", "6", "--json"]);
    expect(client.getAlbumContext).toHaveBeenLastCalledWith("1065960", 6);
    m.resolveFriendId.mockReturnValue(undefined);
    await parse(["1065960"]);
    expect(m.printError).toHaveBeenCalledWith("Pass --friend-id or set default_friend_id");
    expect(process.exitCode).toBe(1);
  });
});
