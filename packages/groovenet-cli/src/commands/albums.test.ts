import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadConfig: vi.fn(),
  client: {
    searchAlbums: vi.fn(),
    deleteAlbum: vi.fn(),
    getAlbumAbout: vi.fn(),
    startAlbumAboutBackfill: vi.fn(),
    getAlbumAboutBackfillRun: vi.fn(),
    getAlbum: vi.fn(),
    getAlbumMarket: vi.fn(),
    refreshAlbumMarket: vi.fn(),
  },
  Client: vi.fn(),
}));

vi.mock("@groovenet/client", () => ({
  loadConfig: mocks.loadConfig,
  GroovenetClient: mocks.Client,
}));
vi.mock("../output.js", async (importOriginal) => ({
  albumYears: (await importOriginal<typeof import("../output.js")>()).albumYears,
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

describe("albums list and show: the original year (#1338)", () => {
  const logged = () =>
    (console.log as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .map((call) => call.join(" "))
      .join("\n");

  it("sends the ownership it is given, and none by default (#1384)", async () => {
    await run("--ownership", "passed, owned");
    expect(mocks.client.searchAlbums).toHaveBeenCalledWith(
      expect.objectContaining({ ownership: ["owned", "passed"] }),
    );
    await run();
    expect(mocks.client.searchAlbums.mock.calls[1][0].ownership).toBeUndefined();
  });

  it("refuses an unknown ownership before any request", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await expect(run("--ownership", "owned,borrowed")).rejects.toThrow(/borrowed/);
    await expect(run("--ownership", ",")).rejects.toThrow(/owned, wanted, passed/);
    expect(mocks.client.searchAlbums).not.toHaveBeenCalled();
  });

  it("lists each album's ownership (#1384)", async () => {
    mocks.client.searchAlbums.mockResolvedValue({
      hits: [
        {
          release_id: "1",
          title: "Want",
          artist: "A",
          year: "0",
          track_count: 1,
          ownership: "wanted",
        },
        { release_id: "2", title: "Old", artist: "A", year: "0", track_count: 1 },
      ],
      estimatedTotalHits: 2,
    });
    await run();
    const out = logged().replace(/\u001b\[[0-9;]*m/g, "");
    expect(out).toMatch(/Ownership/);
    expect(out).toMatch(/Want .*│ wanted\s+│/);
    expect(out).toMatch(/Old .*│\s+│$/m);
  });

  it("adds a Price column when wanted albums have Discogs prices (#1396)", async () => {
    mocks.client.searchAlbums.mockResolvedValue({
      hits: [
        {
          release_id: "1",
          title: "Want",
          artist: "A",
          year: "0",
          track_count: 1,
          ownership: "wanted",
          market: {
            num_for_sale: 3,
            lowest_price: 12.5,
            currency: "USD",
            repress_available: true,
            deal: true,
            checked_at: "2026-12-01T10:00:00.000Z",
          },
        },
        {
          release_id: "2",
          title: "New",
          artist: "A",
          year: "0",
          track_count: 1,
          ownership: "wanted",
        },
      ],
      estimatedTotalHits: 2,
    });
    await run("--ownership", "wanted", "--sort", "lowest_price:asc");
    expect(mocks.client.searchAlbums).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "lowest_price:asc", ownership: ["wanted"] }),
    );
    const out = logged().replace(/\u001b\[[0-9;]*m/g, "");
    expect(out).toMatch(/Price/);
    expect(out).toMatch(/3 from \$12\.50 · repress · deal/);
    expect(out).toMatch(/New .*│ -\s+│$/m);
  });

  it("leaves the Price column out when no album has prices", async () => {
    mocks.client.searchAlbums.mockResolvedValue({
      hits: [{ release_id: "1", title: "Own", artist: "A", year: "0", track_count: 1 }],
      estimatedTotalHits: 1,
    });
    await run();
    expect(logged()).not.toMatch(/Price/);
  });

  it("sends a year range", async () => {
    await run("--year-min", "1955", "--year-max", "1962", "--sort", "year:asc");
    expect(mocks.client.searchAlbums).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "year:asc", year_min: 1955, year_max: 1962 }),
    );
  });

  it("lists the original year, with the pressing only when it differs", async () => {
    mocks.client.searchAlbums.mockResolvedValue({
      hits: [
        {
          release_id: "31930465",
          title: "Time Out",
          artist: "Brubeck",
          year: "2024",
          original_year: 1959,
          track_count: 7,
        },
        {
          release_id: "8133115",
          title: "Tico-Tico",
          artist: "Ethel Smith",
          year: "0",
          original_year: 1944,
          track_count: 3,
        },
        {
          release_id: "9",
          title: "Original",
          artist: "A",
          year: "1974",
          original_year: 1974,
          track_count: 8,
        },
        {
          release_id: "10",
          title: "Unknown",
          artist: "A",
          year: "0",
          track_count: 8,
          album_rating: 4,
        },
      ],
      estimatedTotalHits: 4,
    });
    await run();
    const out = logged().replace(/\u001b\[[0-9;]*m/g, "");
    expect(out).toMatch(/Time Out\s+│ Brubeck\s+│ 1959 │ 2024\s+│/);
    expect(out).toMatch(/Tico-Tico\s+│ Ethel Smith\s+│ 1944 │\s+│/);
    expect(out).toMatch(/Original\s+│ A\s+│ 1974 │\s+│/);
    expect(out).toMatch(/Unknown\s+│ A\s+│ -\s+│\s+│/);
  });

  it("shows both years, and says when the original was set by hand", async () => {
    const program = new Command().exitOverride();
    addAlbumsCommands(program);
    const show = (album: Record<string, unknown>) => {
      mocks.client.getAlbum.mockResolvedValue({ album, tracks: [] });
      return program.parseAsync(["node", "test", "albums", "show", "1"]);
    };
    await show({
      title: "Time Out",
      artist: "B",
      year: "2024",
      original_year: 1959,
      original_year_source: "master",
    });
    expect(logged()).toContain("Year: 1959 · this pressing 2024");
    await show({
      title: "Time Out",
      artist: "B",
      year: "2024",
      original_year: 1958,
      original_year_source: "manual",
    });
    expect(logged()).toContain("Year: 1958 (set by hand) · this pressing 2024");
    expect(logged()).not.toContain("Ownership:");
    await show({ title: "Want", artist: "B", year: "0", ownership: "wanted" });
    expect(logged()).toContain("Ownership: wanted");
    await show({ title: "Original", artist: "B", year: "1974", original_year: 1974 });
    expect(logged()).toContain("Year: 1974\n");
    (console.log as unknown as { mockClear: () => void }).mockClear();
    await show({ title: "Unknown", artist: "B", year: "0" });
    expect(logged()).not.toContain("Year:");
  });

  it("documents the year options in its help", () => {
    const program = new Command();
    addAlbumsCommands(program);
    const list = program.commands
      .find((c) => c.name() === "albums")!
      .commands.find((c) => c.name() === "list")!;
    const help = list
      .helpInformation()
      .split("\n")
      .filter((line) => /year/.test(line))
      .join("\n");
    expect(help).toMatchInlineSnapshot(`
      "  --sort <s>          Sort (created_at:desc, date_added:desc, year:desc,
                            year:asc, title:asc, album_rating:desc, lowest_price:asc,
                            num_for_sale:desc); year sorts by the original year, else
                            the pressing year; the price sorts apply to wanted albums
        --year-min <year>   Earliest original year, inclusive (else the pressing year)
        --year-max <year>   Latest original year, inclusive (else the pressing year)"
    `);
  });
});

describe("albums market (#1396)", () => {
  const logged = () =>
    (console.log as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .map((call) => call.join(" "))
      .join("\n");
  const market = {
    release_id: "100",
    friend_id: 1,
    enabled: true,
    wanted: false,
    refreshing: false,
    checked_at: null,
    this_pressing: null,
    suggested_vg_plus: null,
    suggested_currency: null,
    cheapest_other: null,
    cheapest_other_first: false,
    repress_available: false,
    deal: false,
    pressings_checked: 0,
    master_sell_url: null,
    bandcamp: {
      enabled: false,
      refreshing: false,
      checked_at: null,
      state: "not_checked",
      url: null,
      title: null,
      artist: null,
      label: null,
      confirmed: false,
      packages_known: true,
      vinyl: [],
      digital: null,
      vinyl_in_stock: false,
    },
  };
  const runMarket = (...args: string[]) => {
    const program = new Command().exitOverride();
    addAlbumsCommands(program);
    return program.parseAsync(["node", "test", "albums", "market", ...args]);
  };

  it("shows the stored prices for the default library", async () => {
    mocks.client.getAlbumMarket.mockResolvedValue(market);
    await runMarket("100");
    expect(mocks.client.getAlbumMarket).toHaveBeenCalledWith("100", 1);
    expect(mocks.client.refreshAlbumMarket).not.toHaveBeenCalled();
    expect(logged()).toMatch(/Only wanted albums have prices/);
  });

  it("takes a library, and asks for a refresh with --refresh", async () => {
    mocks.client.getAlbumMarket.mockResolvedValue({ ...market, enabled: false, wanted: true });
    await runMarket("100", "--friend-id", "7", "--refresh");
    expect(mocks.client.getAlbumMarket).toHaveBeenCalledWith("100", 7);
    expect(logged()).toMatch(/Price tracking is off/);
  });

  it("reports a failure and exits non-zero", async () => {
    mocks.client.getAlbumMarket.mockRejectedValue(new Error("Album not found"));
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    await runMarket("100");
    expect(printError).toHaveBeenCalledWith("Album not found");
    expect(exit).toHaveBeenCalledWith(1);
    mocks.client.getAlbumMarket.mockRejectedValue("boom");
    await runMarket("100");
    expect(printError).toHaveBeenLastCalledWith("boom");
  });
});
