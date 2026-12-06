import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Command } from "commander";
import chalk from "chalk";
import type {
  AlbumPromotion,
  AlbumPromotionDetail,
  AlbumPromotionPromoteResponse,
  GroovenetClient,
} from "@groovenet/client";

vi.mock("./friendScope.js", () => ({
  resolveFriendId: (opts: { friendId?: number; allFriends?: boolean }) =>
    opts.allFriends ? undefined : (opts.friendId ?? 6),
}));
vi.mock("./fingerprintLibrary.js", () => ({
  consoleIO: { log: vi.fn(), write: vi.fn() },
  makeClient: vi.fn(),
}));

import {
  addAlbumPromotionCommands,
  albumName,
  formatDetail,
  formatPromoteResult,
  formatPromotions,
  parsePair,
  runKeep,
  runPromote,
  runPromotionShow,
  runPromotionsList,
} from "./albumsPromotions.js";

const album = (release_id: string, ownership: "owned" | "wanted" | "passed" | null) => ({
  release_id,
  title: "Record",
  artist: "Artist",
  year: "1990",
  label: "Label",
  country: null,
  format: "LP",
  cover_url: null,
  ownership,
});

const promotion: AlbumPromotion = {
  id: 4,
  friend_id: 6,
  master_id: 300,
  status: "pending",
  created_at: "2026-12-05T10:00:00.000Z",
  decided_at: null,
  wanted: album("10", "wanted"),
  owned: album("20", "owned"),
};

const track = (track_id: string, position: string | null, title: string, has_audio = false) => ({
  track_id,
  position,
  title,
  has_audio,
});

const detail: AlbumPromotionDetail = {
  promotion,
  mapping: {
    pairs: [
      {
        from: track("10-A1", "A1", "Opening", true),
        to: track("20-A1", "A1", "Opening"),
        method: "position",
        audio: "moves",
      },
      {
        from: track("10-A2", "A2", "Song", true),
        to: track("20-A2", "A2", "Song (Edit)", true),
        method: "position_only",
        audio: "stays",
      },
    ],
    unmatched_wanted: [track("10-B1", null, "Rare")],
    unmatched_owned: [track("20-B9", "B9", "Bonus")],
  },
  wanted_tracks: [],
  owned_tracks: [],
};

const result = (
  over: Partial<AlbumPromotionPromoteResponse> = {},
): AlbumPromotionPromoteResponse => ({
  promotion: { ...promotion, status: "promoted" },
  mapping: detail.mapping,
  result: { wanted_album: "passed", pairs: 2, moved: { "tracks.audio": 1, track_ratings: 0 } },
  already_promoted: false,
  ...over,
});

const io = () => ({ log: vi.fn(), write: vi.fn() });
const text = (lines: string[]) => lines.join("\n");

beforeEach(() => {
  chalk.level = 0;
});

describe("formatting", () => {
  it("names an album with whatever details it has", () => {
    expect(albumName(album("1", "owned"))).toBe("Artist – Record (1990, Label)");
    expect(albumName({ ...album("1", "owned"), year: null, label: null })).toBe("Artist – Record");
  });

  it("lists promotions, or says there are none", () => {
    expect(text(formatPromotions([promotion], "pending"))).toContain(
      "#4 Artist – Record (1990, Label)",
    );
    expect(text(formatPromotions([promotion], "pending"))).toContain(
      "bought as Artist – Record (1990, Label) · release 20",
    );
    expect(formatPromotions([], "kept")).toEqual(["No kept promotions."]);
  });

  it("shows the mapping with how each pair matched and the unmatched tracks", () => {
    const out = text(formatDetail(detail));
    expect(out).toContain("Promotion #4 · pending");
    expect(out).toContain("10-A1  A1 Opening [audio] → A1 Opening  position · audio moves");
    expect(out).toContain(
      "position only, titles differ · both have audio; the wanted copy keeps its own",
    );
    expect(out).toContain(
      "Not matched on the wanted album (their data stays there)\n  10-B1  Rare",
    );
    expect(out).toContain("Only on the bought pressing\n  20-B9  B9 Bonus");
    expect(out).toContain("groovenet albums promotions promote 4");
  });

  it("shows a decided promotion without a mapping, and an empty one", () => {
    const decided = formatDetail({
      ...detail,
      mapping: null,
      promotion: {
        ...promotion,
        status: "promoted",
        decided_at: "2026-12-06T00:00:00.000Z",
        wanted: album("10", null),
      },
    });
    expect(text(decided)).toContain("promoted 2026-12-06T00:00:00.000Z");
    expect(text(decided)).toContain("release 10 (removed)");
    expect(text(decided)).not.toContain("Track mapping");
    const empty = formatDetail({
      ...detail,
      mapping: { pairs: [], unmatched_wanted: [], unmatched_owned: [] },
    });
    expect(text(empty)).toContain("No tracks matched.");
  });

  it("summarises a promote, a repeat and a removal", () => {
    expect(formatPromoteResult(result())).toEqual([
      "Promoted #4: 2 tracks mapped.",
      "Moved: tracks.audio 1",
      "The wanted album is now passed; what didn't move stays on it.",
    ]);
    const again = formatPromoteResult(
      result({
        already_promoted: true,
        result: { wanted_album: "removed", pairs: 0, moved: {} },
      }),
    );
    expect(again).toEqual([
      "Already promoted; nothing moved this time.",
      "Moved: nothing",
      "The wanted album had nothing left and was removed.",
    ]);
    expect(text(formatPromoteResult(result({ result: null })))).toContain("Track mapping");
    expect(formatPromoteResult(result({ result: null, mapping: null }))).toEqual([]);
  });

  it("parses --pair", () => {
    expect(parsePair("10-A1=20-A2")).toEqual({ from: "10-A1", to: "20-A2" });
    expect(parsePair("10-A1=")).toEqual({ from: "10-A1", to: null });
    expect(() => parsePair("=x")).toThrow(/FROM=TO/);
    expect(() => parsePair("nope")).toThrow(/FROM=TO/);
  });
});

describe("run functions", () => {
  it("lists for the default library, a release, or every library", async () => {
    const client = { listAlbumPromotions: vi.fn(async () => [promotion]) };
    const out = io();
    await runPromotionsList(client, {}, out);
    expect(client.listAlbumPromotions).toHaveBeenCalledWith({ status: "pending", friend_id: 6 });
    expect(out.log).toHaveBeenCalledWith(expect.stringContaining("#4"));
    await runPromotionsList(
      client,
      { allFriends: true, status: "kept", release: "10", json: true },
      out,
    );
    expect(client.listAlbumPromotions).toHaveBeenLastCalledWith({
      status: "kept",
      release_id: "10",
    });
    expect(JSON.parse(out.write.mock.calls[0][0])).toEqual([promotion]);
  });

  it("shows one, as text or JSON", async () => {
    const client = { getAlbumPromotion: vi.fn(async () => detail) };
    const out = io();
    expect(await runPromotionShow(client, 4, {}, out)).toBe(0);
    expect(out.log).toHaveBeenCalledWith(expect.stringContaining("Promotion #4"));
    await runPromotionShow(client, 4, { json: true }, out);
    expect(JSON.parse(out.write.mock.calls[0][0]).promotion.id).toBe(4);
  });

  it("promotes with fixes and a dry run", async () => {
    const client = { promoteAlbumPromotion: vi.fn(async () => result()) };
    const out = io();
    await runPromote(client, 4, { pair: ["10-B1=20-B9"], dryRun: true }, out);
    expect(client.promoteAlbumPromotion).toHaveBeenCalledWith(4, {
      pairs: [{ from: "10-B1", to: "20-B9" }],
      dry_run: true,
    });
    expect(out.log).toHaveBeenCalledWith("Promoted #4: 2 tracks mapped.");
    await runPromote(client, 4, { json: true }, out);
    expect(client.promoteAlbumPromotion).toHaveBeenLastCalledWith(4, { pairs: [], dry_run: false });
    expect(JSON.parse(out.write.mock.calls[0][0]).already_promoted).toBe(false);
  });

  it("keeps both", async () => {
    const kept = { ...promotion, status: "kept" as const };
    const client = { keepAlbumPromotion: vi.fn(async () => ({ promotion: kept })) };
    const out = io();
    await runKeep(client, 4, {}, out);
    expect(out.log).toHaveBeenCalledWith(
      "Kept both: Artist – Record (1990, Label) stays wanted; #4 won't be offered again.",
    );
    await runKeep(client, 4, { json: true }, out);
    expect(JSON.parse(out.write.mock.calls[0][0]).status).toBe("kept");
  });
});

describe("commander wiring", () => {
  const client = {
    listAlbumPromotions: vi.fn(async () => []),
    getAlbumPromotion: vi.fn(async () => detail),
    promoteAlbumPromotion: vi.fn(async () => result()),
    keepAlbumPromotion: vi.fn(async () => ({ promotion })),
  };
  let program: Command;

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    program = new Command().exitOverride();
    addAlbumPromotionCommands(
      program.command("albums"),
      () => client as unknown as GroovenetClient,
    );
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  const run = (...args: string[]) =>
    program.parseAsync(["node", "groovenet", "albums", "promotions", ...args]);

  it("lists by default and with a status", async () => {
    await run();
    expect(client.listAlbumPromotions).toHaveBeenCalledWith({ status: "pending", friend_id: 6 });
    await run("list", "--status", "promoted", "--friend-id", "2");
    expect(client.listAlbumPromotions).toHaveBeenLastCalledWith({
      status: "promoted",
      friend_id: 2,
    });
    await expect(run("list", "--status", "gone")).rejects.toThrow(/--status is one of/);
  });

  it("shows, promotes and keeps", async () => {
    await run("show", "4", "--json");
    expect(client.getAlbumPromotion).toHaveBeenCalledWith(4);
    await run("promote", "4", "--pair", "a=b", "--pair", "c=", "--dry-run");
    expect(client.promoteAlbumPromotion).toHaveBeenCalledWith(4, {
      pairs: [
        { from: "a", to: "b" },
        { from: "c", to: null },
      ],
      dry_run: true,
    });
    await run("keep", "4");
    expect(client.keepAlbumPromotion).toHaveBeenCalledWith(4);
    expect(process.exitCode).toBe(0);
  });

  it("reports a failure with exit code 1", async () => {
    client.keepAlbumPromotion.mockRejectedValueOnce(new Error("Already promoted"));
    await run("keep", "4");
    expect(process.exitCode).toBe(1);
    client.keepAlbumPromotion.mockRejectedValueOnce("plain");
    await run("keep", "4");
    expect(process.exitCode).toBe(1);
  });
});
