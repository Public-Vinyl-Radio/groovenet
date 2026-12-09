import { Command } from "commander";
import chalk from "chalk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DiscogsDiscographyResponse,
  DiscogsLabelResponse,
  DiscogsMasterResponse,
  DiscogsSearchResponse,
  GroovenetClient,
} from "@groovenet/client";
import {
  addDiscogsCommands,
  communityText,
  compactCount,
  exploreOptions,
  formatDiscography,
  formatLabel,
  formatMaster,
  formatSearch,
  libraryTag,
  runDiscography,
  runLabel,
  runMaster,
  runSearch,
  sortOption,
  sourceLine,
} from "./discogs.js";

chalk.level = 0;

const none = { status: null, release_id: null, friend_id: null };
const source = {
  fetched_at: "2026-12-08T10:00:00.000Z",
  cached: true,
  pages_fetched: 5,
  total_items: 812,
  truncated: true,
};

const discography: DiscogsDiscographyResponse = {
  artist: { id: 30724, name: "Santana", urls: [], library: { owned: 2, wanted: 1, passed: 0 } },
  formats: "albums",
  items: [
    {
      kind: "master",
      id: 31599,
      master_id: 31599,
      release_id: 1,
      title: "Abraxas",
      artist: "Santana",
      year: 1970,
      format: null,
      label: null,
      thumb: null,
      community: { have: 52418, want: 6631 },
      library: { status: "owned", release_id: "1", friend_id: 6 },
    },
    {
      kind: "release",
      id: 9,
      master_id: null,
      release_id: 9,
      title: "Live",
      artist: "Santana",
      year: null,
      format: "LP, Album, Live",
      label: "Columbia",
      thumb: null,
      community: { have: null, want: 12 },
      library: none,
      dismissed: true,
    },
  ],
  hidden: { formats: 3, owned: 1 },
  source,
};

const label: DiscogsLabelResponse = {
  label: { id: 1, name: "Planet E" },
  formats: "all",
  items: [
    {
      kind: "master",
      id: 7044,
      master_id: 7044,
      title: "Programmed",
      artist: "Innerzone Orchestra",
      year: 1999,
      format: "2xLP, Album",
      catno: "PE65234",
      thumb: null,
      community: { have: null, want: null },
      releases: [
        { release_id: 2913, title: "Programmed", year: 1999, format: "2xLP", catno: "PE65234" },
        { release_id: 2914, title: "Programmed", year: 1999, format: "CD", catno: "PE65234CD" },
      ],
      library: { status: "wanted", release_id: "2913", friend_id: 6 },
    },
    {
      kind: "release",
      id: 4400,
      master_id: null,
      title: "Untitled",
      artist: "",
      year: 2004,
      format: '12"',
      catno: null,
      thumb: null,
      community: { have: null, want: null },
      releases: [{ release_id: 4400, title: "Untitled", year: 2004, format: '12"', catno: null }],
      library: none,
    },
  ],
  hidden: { formats: 0, owned: 0 },
  source: { ...source, cached: false, truncated: false, pages_fetched: 1, total_items: null },
};

const search: DiscogsSearchResponse = {
  query: {
    style: "Afrobeat",
    genre: null,
    year_from: 1970,
    year_to: null,
    country: "Nigeria",
    sort: "want",
  },
  formats: "albums",
  items: [
    {
      master_id: 62413,
      title: "Zombie",
      artist: "Fela And Afrika 70",
      year: 1976,
      styles: ["Afrobeat"],
      genres: ["Jazz"],
      country: "Nigeria",
      format: "Vinyl, LP, Album",
      label: "Coconut",
      thumb: null,
      community: { have: 5432, want: 9876 },
      library: { status: "passed", release_id: "3", friend_id: 6 },
    },
    {
      master_id: 1,
      title: "Untitled",
      artist: "",
      year: null,
      styles: [],
      genres: [],
      country: null,
      format: null,
      label: null,
      thumb: null,
      community: { have: null, want: null },
      library: none,
    },
  ],
  hidden: { formats: 0, owned: 0, years: 2 },
  source,
};

const master: DiscogsMasterResponse = {
  master_id: 1000,
  title: "Stardiver",
  artist: "Electric Universe",
  artists: [
    { id: 21849, name: "Electric Universe", library: { owned: 1, wanted: 2, passed: 0 } },
    { id: null, name: "Guest", library: null },
  ],
  year: 1997,
  styles: ["Goa Trance"],
  genres: ["Electronic"],
  tracklist: [
    { position: "", title: "Side A", duration: null, type: "heading" },
    { position: "1", title: "Alien Groove", duration: "7:00", type: "track" },
    { position: "", title: "Hidden", duration: null, type: "track" },
  ],
  main_release_id: 66785,
  thumb: null,
  num_for_sale: 9,
  lowest_price: 9.36,
  community: { have: 40, want: 12, seen_at: "2026-12-01T00:00:00.000Z" },
  library: { status: "owned", release_id: "66785", friend_id: 6 },
  dismissed: true,
  versions: [
    {
      release_id: 66785,
      title: "Stardiver",
      format: "2xLP",
      label: "Dragonfly",
      country: "UK",
      released: "1997-05-01",
      library: { status: "owned", release_id: "66785", friend_id: 6 },
    },
  ],
  source: { fetched_at: "2026-12-08T00:00:00.000Z", cached: false },
};

const io = () => {
  const out = { lines: [] as string[], text: "" };
  return {
    out,
    io: { log: (l: string) => out.lines.push(l), write: (t: string) => (out.text += t) },
  };
};

describe("formatting", () => {
  it("compacts counts and tags library status", () => {
    expect(compactCount(null)).toBe("-");
    expect(compactCount(999)).toBe("999");
    expect(compactCount(4210)).toBe("4.2k");
    expect(compactCount(5000)).toBe("5k");
    expect(compactCount(52418)).toBe("52k");
    expect(communityText({ have: 1, want: null })).toBe("have 1 · want -");
    expect(libraryTag({ status: "wanted", release_id: "1", friend_id: 6 })).toBe("[wanted]");
    expect(libraryTag(none, true)).toBe("[dismissed]");
    expect(libraryTag(none)).toBe("");
  });

  it("describes where the rows came from", () => {
    expect(sourceLine(source)).toBe(
      "from cache, fetched 2026-12-08 · 5 pages · 812 on Discogs · truncated: more pages exist (--max-pages)",
    );
    expect(sourceLine(label.source)).toBe("fetched 2026-12-08 · 1 page");
  });

  it("prints a discography", () => {
    expect(formatDiscography(discography)).toEqual([
      "Santana (Discogs artist 30724)",
      "In your library: 2 owned, 1 wanted, 0 passed",
      "  1970  Abraxas  master 31599  have 52k · want 6.6k  [owned]",
      "  ----  Live  release 9  LP, Album, Live  have - · want 12  [dismissed]",
      "Hidden: 3 not albums (--all-formats), 1 owned",
      sourceLine(source),
    ]);
    const empty = formatDiscography({
      ...discography,
      artist: { ...discography.artist, name: null },
      items: [],
      hidden: { formats: 0, owned: 0 },
    });
    expect(empty.slice(0, 3)).toEqual([
      "Artist 30724 (Discogs artist 30724)",
      "In your library: 2 owned, 1 wanted, 0 passed",
      "  No releases to show.",
    ]);
  });

  it("prints a label's catalogue", () => {
    expect(formatLabel(label)).toEqual([
      "Planet E (Discogs label 1)",
      "  1999  Innerzone Orchestra – Programmed  master 7044  PE65234  2 releases  [wanted]",
      "  2004  Untitled  release 4400",
      sourceLine(label.source),
    ]);
    expect(formatLabel({ ...label, label: { id: 1, name: null }, items: [] }).slice(0, 2)).toEqual([
      "Label (Discogs label 1)",
      "  No releases to show.",
    ]);
  });

  it("prints a search", () => {
    expect(formatSearch(search)).toEqual([
      "Discogs masters: style Afrobeat, from Nigeria, 1970–… (sorted by want)",
      "  1976  Fela And Afrika 70 – Zombie  master 62413  Afrobeat  have 5.4k · want 9.9k  [passed]",
      "  ----  Untitled  master 1  have - · want -",
      "Hidden: 2 outside the years",
      sourceLine(source),
    ]);
    const plain = formatSearch({
      ...search,
      query: { ...search.query, style: null, genre: "Jazz", country: null, year_from: null },
      items: [],
      hidden: { formats: 0, owned: 0, years: 0 },
    });
    expect(plain.slice(0, 2)).toEqual([
      "Discogs masters: genre Jazz (sorted by want)",
      "  No masters to show.",
    ]);
  });

  it("prints a master with its pressings", () => {
    expect(formatMaster(master)).toEqual([
      "Electric Universe – Stardiver [owned] [dismissed]",
      "  Master 1000 · 1997 · main release 66785",
      "  Electronic, Goa Trance",
      "  have 40 · want 12 (seen 2026-12-01)",
      "  Electric Universe: 1 owned, 2 wanted in your library",
      "Tracklist",
      "  Side A",
      "  1  Alien Groove  7:00",
      "  -  Hidden",
      "Vinyl pressings (1)",
      "  66785  1997 · Dragonfly · UK · 2xLP  [owned]",
      "fetched 2026-12-08",
    ]);
    const bare = formatMaster({
      ...master,
      year: null,
      main_release_id: null,
      styles: [],
      genres: [],
      tracklist: [],
      artists: [],
      community: { have: null, want: null, seen_at: null },
      library: none,
      dismissed: undefined,
      versions: null,
      source: { fetched_at: "2026-12-08T00:00:00.000Z", cached: true },
    });
    expect(bare).toEqual([
      "Electric Universe – Stardiver",
      "  Master 1000",
      "  community counts not seen yet (a search or discography listing brings them)",
      "from cache, fetched 2026-12-08",
    ]);
  });
});

describe("formatting edge cases", () => {
  it("prints a label with hidden rows, an open-ended year range and unseen dates", () => {
    expect(formatLabel({ ...label, hidden: { formats: 2, owned: 0 } })).toContain(
      "Hidden: 2 not albums (--all-formats)",
    );
    expect(
      formatSearch({ ...search, query: { ...search.query, year_from: null, year_to: 1980 } })[0],
    ).toContain("…–1980");
    expect(formatMaster({ ...master, community: { have: 1, want: 2, seen_at: null } })).toContain(
      "  have 1 · want 2",
    );
  });
});

describe("running", () => {
  it("maps the listing flags", () => {
    expect(exploreOptions({})).toEqual({});
    expect(
      exploreOptions({ allFormats: true, hideOwned: true, refresh: true, maxPages: 2 }),
    ).toEqual({
      formats: "all",
      includeOwned: false,
      refresh: true,
      maxPages: 2,
    });
  });

  it("prints a discography or its JSON", async () => {
    const client = { getDiscogsDiscography: vi.fn().mockResolvedValue(discography) };
    const a = io();
    await runDiscography(client, "santana", { hideOwned: true }, a.io);
    expect(client.getDiscogsDiscography).toHaveBeenCalledWith("santana", { includeOwned: false });
    expect(a.out.lines[0]).toBe("Santana (Discogs artist 30724)");
    const b = io();
    await runDiscography(client, "30724", { json: true }, b.io);
    expect(JSON.parse(b.out.text)).toEqual(discography);
  });

  it("prints a label", async () => {
    const client = { getDiscogsLabelReleases: vi.fn().mockResolvedValue(label) };
    const a = io();
    await runLabel(client, "planet-e", { allFormats: true }, a.io);
    expect(client.getDiscogsLabelReleases).toHaveBeenCalledWith("planet-e", { formats: "all" });
    expect(a.out.lines[0]).toBe("Planet E (Discogs label 1)");
  });

  it("searches, taking --year as a one-year range, and needs a style or genre", async () => {
    const client = { searchDiscogs: vi.fn().mockResolvedValue(search) };
    const a = io();
    await runSearch(client, { style: "Dub", year: 1976, country: "Jamaica", sort: "have" }, a.io);
    expect(client.searchDiscogs).toHaveBeenCalledWith(
      { style: "Dub", year_from: 1976, year_to: 1976, country: "Jamaica", sort: "have" },
      {},
    );
    await runSearch(client, { genre: "Jazz", yearFrom: 1960, maxPages: 1 }, a.io);
    expect(client.searchDiscogs).toHaveBeenLastCalledWith(
      { genre: "Jazz", year_from: 1960 },
      { maxPages: 1 },
    );
    await expect(runSearch(client, { country: "UK" }, a.io)).rejects.toThrow(
      "Give --style or --genre",
    );
  });

  it("reads a master and refuses a non-numeric id", async () => {
    const client = { getDiscogsMaster: vi.fn().mockResolvedValue(master) };
    const a = io();
    await runMaster(client, " 1000 ", { versions: true, refresh: true }, a.io);
    expect(client.getDiscogsMaster).toHaveBeenCalledWith("1000", {
      includeVersions: true,
      refresh: true,
    });
    await runMaster(client, "1000", {}, a.io);
    expect(client.getDiscogsMaster).toHaveBeenLastCalledWith("1000", {});
    await expect(runMaster(client, "abc", {}, a.io)).rejects.toThrow("not a Discogs master ID");
  });

  it("accepts known sorts only", () => {
    expect(sortOption("want")).toBe("want");
    expect(() => sortOption("price")).toThrow("expected one of");
  });
});

describe("the discogs command", () => {
  let client: Record<string, ReturnType<typeof vi.fn>>;
  const run = async (...args: string[]) => {
    const program = new Command().exitOverride();
    addDiscogsCommands(program, () => client as unknown as GroovenetClient);
    await program.parseAsync(["node", "groovenet", "discogs", ...args]);
  };

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    process.exitCode = undefined;
    client = {
      getDiscogsDiscography: vi.fn().mockResolvedValue(discography),
      getDiscogsLabelReleases: vi.fn().mockResolvedValue(label),
      searchDiscogs: vi.fn().mockResolvedValue(search),
      getDiscogsMaster: vi.fn().mockResolvedValue(master),
    };
  });

  it("wires every subcommand and its flags", async () => {
    await run("discography", "santana", "--all-formats", "--max-pages", "2", "--json");
    expect(client.getDiscogsDiscography).toHaveBeenCalledWith("santana", {
      formats: "all",
      maxPages: 2,
    });
    await run("label", "1", "--hide-owned", "--refresh");
    expect(client.getDiscogsLabelReleases).toHaveBeenCalledWith("1", {
      includeOwned: false,
      refresh: true,
    });
    await run(
      "search",
      "--style",
      "Afrobeat",
      "--year-from",
      "1970",
      "--year-to",
      "1979",
      "--sort",
      "want",
    );
    expect(client.searchDiscogs).toHaveBeenCalledWith(
      { style: "Afrobeat", year_from: 1970, year_to: 1979, sort: "want" },
      {},
    );
    await run("master", "1000", "--versions");
    expect(client.getDiscogsMaster).toHaveBeenCalledWith("1000", { includeVersions: true });
    expect(process.exitCode).toBeUndefined();
  });

  it("prints an error and exits 1 when the server refuses", async () => {
    client.getDiscogsMaster.mockRejectedValue(new Error("Exploring Discogs needs a Discogs token"));
    await run("master", "1000");
    expect(process.exitCode).toBe(1);
    client.searchDiscogs.mockRejectedValue("boom");
    await run("search", "--genre", "Jazz");
    expect(process.exitCode).toBe(1);
    process.exitCode = undefined;
  });
});
