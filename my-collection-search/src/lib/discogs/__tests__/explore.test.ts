import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  asId,
  asYear,
  cachedListingUsable,
  clampMaxPages,
  discographyAlbumCheck,
  discogsSearchQuery,
  exploreCacheDays,
  exploreSearchCacheDays,
  formatTokens,
  isAlbumFormat,
  isFresh,
  isSharedArtistName,
  isSharedLabelName,
  isSidesTitle,
  joinArtists,
  mainReleaseFormat,
  parseArtistReleasesPage,
  parseEntityProfile,
  parseLabelReleasesPage,
  parseMaster,
  parseSearchPage,
  searchParams,
  searchQueryKey,
  splitSearchTitle,
} from "../explore";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(path.join(__dirname, "fixtures", name), "utf8"));

describe("parseArtistReleasesPage", () => {
  it("keeps Main masters and master-less releases, without counts when the listing has none", () => {
    const page = parseArtistReleasesPage(fixture("explore/artist-releases.documented.json"));
    expect(page.pages).toBe(1);
    expect(page.total_items).toBe(9);
    expect(page.skipped).toEqual({ not_main: 1 });
    expect(page.items.map((i) => [i.kind, i.id, i.master_id, i.release_id])).toEqual([
      ["master", 173765, 173765, 3128432],
      ["release", 4299404, null, 4299404],
      ["master", 156551, 156551, 1905922],
    ]);
    expect(page.items[0]).toMatchObject({
      title: "Curb",
      artist: "Nickelback",
      year: 1996,
      format: null,
      label: null,
      community: { have: null, want: null },
    });
    expect(page.items[1]).toMatchObject({
      format: "CD, EP",
      label: "Not On Label (Nickelback Self-released)",
    });
  });

  it("reads community counts from stats when the listing carries them", () => {
    const page = parseArtistReleasesPage(fixture("explore/artist-releases.with-stats.json"));
    expect(page.pages).toBe(7);
    expect(page.total_items).toBe(19);
    expect(page.items[1]).toMatchObject({
      kind: "master",
      title: "Abraxas",
      community: { have: 52418, want: 6631 },
    });
    expect(page.items[2].community).toEqual({ have: 40, want: 12 });
  });

  it("skips invalid rows, unknown types and releases that belong to a master", () => {
    const page = parseArtistReleasesPage({
      releases: [
        null,
        { id: "x", role: "Main", type: "master" },
        { id: 5, role: "Main", type: "label" },
        { id: 6, role: "Main", type: "release", master_id: 99 },
        { id: 7, role: "Main", type: "release", master_id: 0, title: "Kept", artist: "A (2)" },
      ],
    });
    expect(page.skipped).toEqual({ invalid: 2 + 1, has_master: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: 7, artist: "A", thumb: null, year: null });
  });

  it("survives an empty or broken payload", () => {
    expect(parseArtistReleasesPage(null)).toEqual({
      items: [],
      pages: 1,
      total_items: null,
      skipped: {},
    });
    expect(parseArtistReleasesPage({ pagination: { pages: 0 }, releases: "x" }).pages).toBe(1);
  });
});

describe("parseLabelReleasesPage", () => {
  it("keeps every release, skips Various, and keeps a master id when one is listed", () => {
    const page = parseLabelReleasesPage(fixture("explore/label-releases.documented.json"));
    expect(page.skipped).toEqual({ various: 1 });
    expect(page.items.map((i) => [i.release_id, i.master_id, i.catno])).toEqual([
      [2801, null, "!K7071CD"],
      [2913, null, "PE65234"],
      [4400, null, "PE65271"],
      [2914, 7044, "PE65234CD"],
    ]);
    expect(page.items[1]).toMatchObject({
      title: "Programmed",
      artist: "Innerzone Orchestra",
      year: 1999,
      format: "2xLP, Album",
      thumb: null,
      community: { have: null, want: null },
    });
  });

  it("skips rows without an id", () => {
    expect(parseLabelReleasesPage({ releases: [{ title: "x" }] }).skipped).toEqual({ invalid: 1 });
  });
});

describe("parseSearchPage", () => {
  it("reads masters with styles, genres, country and have/want; skips Various", () => {
    const page = parseSearchPage(fixture("explore/search-masters.documented.json"));
    expect(page.pages).toBe(66);
    expect(page.total_items).toBe(198);
    expect(page.skipped).toEqual({ various: 1 });
    expect(page.items[0]).toEqual({
      master_id: 62413,
      title: "Zombie",
      artist: "Fela And Afrika 70",
      year: 1976,
      styles: ["Afrobeat"],
      genres: ["Jazz", "Funk / Soul"],
      country: "Nigeria",
      format: "Vinyl, LP, Album",
      label: "Coconut",
      thumb: "https://i.discogs.com/example/zombie-150.jpeg",
      community: { have: 5432, want: 9876 },
    });
    expect(page.items[1]).toMatchObject({
      artist: "Tony Allen",
      year: null,
      thumb: "https://i.discogs.com/example/jealousy-600.jpeg",
      community: { have: null, want: null },
    });
  });

  it("takes the id of a master row without master_id, and skips rows with neither", () => {
    const page = parseSearchPage({
      results: [
        { type: "master", id: 3, title: "No Dash" },
        { type: "release", id: 4, title: "A - B" },
        { title: "A - B", format: "x" },
      ],
    });
    expect(page.items).toEqual([
      expect.objectContaining({ master_id: 3, artist: "", title: "No Dash", format: null }),
    ]);
    expect(page.skipped).toEqual({ invalid: 2 });
  });
});

describe("parseMaster", () => {
  it("reads the documented master", () => {
    const master = parseMaster(fixture("explore/master.documented.json"));
    expect(master).toEqual({
      master_id: 1000,
      title: "Stardiver",
      artist: "Electric Universe",
      artists: [{ id: 21849, name: "Electric Universe" }],
      year: 1997,
      styles: ["Goa Trance"],
      genres: ["Electronic"],
      tracklist: [
        { position: "1", title: "Alien Groove", duration: "7:00", type: "track" },
        { position: "", title: "Side B", duration: null, type: "heading" },
        { position: "2", title: "Stardiver", duration: "8:13", type: "track" },
      ],
      main_release_id: 66785,
      thumb: expect.stringContaining("150x150"),
      num_for_sale: 9,
      lowest_price: 9.36,
    });
  });

  it("is null without an id and tolerates missing fields", () => {
    expect(parseMaster({ title: "x" })).toBeNull();
    expect(parseMaster([])).toBeNull();
    expect(
      parseMaster({ id: 5, year: 0, lowest_price: null, images: [{ uri: "u" }] }),
    ).toMatchObject({
      master_id: 5,
      year: null,
      lowest_price: null,
      thumb: "u",
      num_for_sale: null,
      tracklist: [],
    });
  });
});

describe("parser fallbacks", () => {
  it("covers credited names, images without uri150, untyped tracks and a 0000 year", () => {
    expect(joinArtists([{ id: 4, anv: "Fela" }]).artists).toEqual([{ id: 4, name: "Fela" }]);
    expect(
      parseMaster({ id: 1, images: [{ type: "secondary" }], tracklist: [{ title: "x" }] }),
    ).toMatchObject({ thumb: null, tracklist: [{ type: "track", position: "", duration: null }] });
    expect(asYear("0000")).toBeNull();
    expect(searchQueryKey(discogsSearchQuery({ genre: "Jazz", country: "US" }))).toBe(
      "country=us&genre=jazz&style=&year=",
    );
  });
});

describe("joinArtists", () => {
  it("joins credits with their join words and prefers the credited name", () => {
    expect(
      joinArtists([
        { id: 1, name: "Fela Kuti", anv: "Fela", join: "&" },
        { id: 2, name: "Africa 70 (2)", join: "," },
        { name: "Ginger Baker" },
        { join: "x" },
      ]),
    ).toEqual({
      artists: [
        { id: 1, name: "Fela Kuti" },
        { id: 2, name: "Africa 70" },
        { id: null, name: "Ginger Baker" },
      ],
      display: "Fela & Africa 70, Ginger Baker",
    });
  });
});

describe("parseEntityProfile", () => {
  it("reads an artist's recorded profile and a label's documented one", () => {
    const artist = parseEntityProfile(fixture("artist_30724.json"));
    expect(artist).toMatchObject({ id: 30724, name: "Santana" });
    expect(artist!.urls.every((u) => /^https?:\/\//.test(u))).toBe(true);
    expect(parseEntityProfile(fixture("explore/label-1.documented.json"))).toEqual({
      id: 1,
      name: "Planet E",
      urls: [
        "http://www.planet-e.net",
        "http://planetecommunications.bandcamp.com",
        "http://myspace.com/planetecom",
      ],
    });
  });

  it("is null without an id or name, and drops non-web URLs", () => {
    expect(parseEntityProfile({ id: 1 })).toBeNull();
    expect(parseEntityProfile({ name: "x" })).toBeNull();
    expect(parseEntityProfile({ id: 2, name: "B", urls: ["ftp://x", "https://y"] })!.urls).toEqual([
      "https://y",
    ]);
  });
});

describe("the format filter", () => {
  it.each([
    ["Vinyl, LP, Album", true],
    ["LP, Album", true],
    ["2xLP, Album", true],
    ["CD, Album", true],
    ["Cass, Album", true],
    ["LP", true],
    ["2 x LP, Gat", true],
    ["Vinyl, LP, Album, Live", true],
    ["CD, Mini-Album", true],
    ["LP, Album, RE, 180", true],
    [["Vinyl", "LP", "Album"], true],
    ["CD, EP", false],
    ['12", Single', false],
    ['7", 45 RPM, Single', false],
    ['12", Maxi-Single', false],
    ["2xCD, Comp", false],
    ["LP, Compilation", false],
    ["LP, Album, Promo", false],
    ["LP, Album, Unofficial Release", false],
    ["LP, Unofficial", false],
    ["CD, Smplr", false],
    ['12"', false],
    ["CD, Mixed", false],
    [["Vinyl", "LP", "Compilation"], false],
  ])("%j → %s", (format, kept) => {
    expect(isAlbumFormat(format)).toBe(kept);
  });

  it("keeps a record whose format is unknown", () => {
    expect(isAlbumFormat(null)).toBe(true);
    expect(isAlbumFormat(undefined)).toBe(true);
    expect(isAlbumFormat("")).toBe(true);
    expect(isAlbumFormat([])).toBe(true);
  });

  it("splits format text into tokens", () => {
    expect(formatTokens("2xLP, Album ,  ")).toEqual(["lp", "album"]);
    expect(formatTokens(["Vinyl", "LP, Album"])).toEqual(["vinyl", "lp", "album"]);
  });
});

describe("shared ids", () => {
  it("names Various, Unknown Artist and Not On Label", () => {
    expect(isSharedArtistName("Various")).toBe(true);
    expect(isSharedArtistName(" unknown artist ")).toBe(true);
    expect(isSharedArtistName("Various Artists")).toBe(true);
    expect(isSharedArtistName("Variously")).toBe(false);
    expect(isSharedLabelName("Not On Label (Fela Self-released)")).toBe(true);
    expect(isSharedLabelName("Planet E")).toBe(false);
  });
});

describe("values", () => {
  it("reads ids and years defensively", () => {
    expect(asId("123")).toBe(123);
    expect(asId(" 7 ")).toBe(7);
    expect(asId(0)).toBeNull();
    expect(asId(1.5)).toBeNull();
    expect(asId("12a")).toBeNull();
    expect(asYear("1991-05-01")).toBe(1991);
    expect(asYear(1997)).toBe(1997);
    expect(asYear("0")).toBeNull();
    expect(asYear(0)).toBeNull();
    expect(asYear("")).toBeNull();
    expect(asYear(null)).toBeNull();
  });

  it("splits search titles", () => {
    expect(splitSearchTitle("A - B - C")).toEqual({ artist: "A", title: "B - C" });
    expect(splitSearchTitle("Solo")).toEqual({ artist: "", title: "Solo" });
  });
});

describe("cache freshness", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

  it("reads the cache windows from the environment, with defaults", () => {
    expect(exploreCacheDays(undefined)).toBe(30);
    expect(exploreCacheDays("")).toBe(30);
    expect(exploreCacheDays("-1")).toBe(30);
    expect(exploreCacheDays("abc")).toBe(30);
    expect(exploreCacheDays("2")).toBe(2);
    expect(exploreSearchCacheDays(undefined)).toBe(7);
    expect(exploreSearchCacheDays("1.5")).toBe(1.5);
  });

  it("is fresh inside the window only", () => {
    expect(isFresh(daysAgo(29), 30, now)).toBe(true);
    expect(isFresh(daysAgo(30), 30, now)).toBe(false);
    expect(isFresh(daysAgo(1).toISOString(), 30, now)).toBe(true);
    expect(isFresh(null, 30, now)).toBe(false);
    expect(isFresh("not a date", 30, now)).toBe(false);
  });

  it("re-uses a truncated listing only when it went at least as deep", () => {
    const opts = { days: 30, now, maxPages: 5 };
    const row = { fetched_at: daysAgo(1), truncated: true, pages_fetched: 5 };
    expect(cachedListingUsable(row, opts)).toBe(true);
    expect(cachedListingUsable({ ...row, pages_fetched: 2 }, opts)).toBe(false);
    expect(cachedListingUsable({ ...row, pages_fetched: 2, truncated: false }, opts)).toBe(true);
    expect(cachedListingUsable({ ...row, fetched_at: daysAgo(31) }, opts)).toBe(false);
    expect(cachedListingUsable(null, opts)).toBe(false);
  });

  it("clamps the page cap", () => {
    expect(clampMaxPages(undefined)).toBe(5);
    expect(clampMaxPages(Number.NaN)).toBe(5);
    expect(clampMaxPages(0)).toBe(1);
    expect(clampMaxPages(3.7)).toBe(3);
    expect(clampMaxPages(99)).toBe(20);
  });
});

describe("search queries", () => {
  it("sends one year only, and keys the same search however it is spelled", () => {
    const a = discogsSearchQuery({ style: " Afrobeat ", year_from: 1975, year_to: 1975 });
    const b = discogsSearchQuery({ style: "afrobeat", year_from: 1975, year_to: 1975 });
    expect(a).toEqual({ style: "Afrobeat", genre: null, year: 1975, country: null });
    expect(searchQueryKey(a)).toBe(searchQueryKey(b));
    expect(searchQueryKey(a)).toBe("country=&genre=&style=afrobeat&year=1975");
    expect(discogsSearchQuery({ year_from: 1970, year_to: 1979, genre: "" }).year).toBeNull();
    expect(discogsSearchQuery({ genre: "" }).genre).toBeNull();
  });

  it("builds the Discogs query string", () => {
    const q = discogsSearchQuery({
      style: "Dub",
      genre: "Reggae",
      year_from: 1976,
      year_to: 1976,
      country: "Jamaica",
    });
    expect(searchParams(q, 2).toString()).toBe(
      "type=master&style=Dub&genre=Reggae&year=1976&country=Jamaica&per_page=100&page=2",
    );
    expect(searchParams(discogsSearchQuery({}), 1).toString()).toBe(
      "type=master&per_page=100&page=1",
    );
  });
});

describe("singles in discographies (#1438)", () => {
  const master = (title: string) => ({ kind: "master" as const, format: null, title });

  it("calls an A / B master title a single", () => {
    for (const title of [
      "Viva Nigeria / Witchcraft",
      "Wayo / Lover",
      "Black Man's Cry / Beautiful Dancer",
    ]) {
      expect(isSidesTitle(title)).toBe(true);
      expect(discographyAlbumCheck(master(title))).toEqual({ album: false, by: "sides_title" });
    }
    expect(isSidesTitle("AC/DC Live")).toBe(false);
    expect(isSidesTitle("Expensive Shit")).toBe(false);
  });

  it("lets a listed format decide first, and a release keep its A / B title", () => {
    expect(discographyAlbumCheck({ kind: "master", format: "LP, Album", title: "A / B" })).toEqual({
      album: true,
      by: "format",
    });
    expect(
      discographyAlbumCheck({ kind: "release", format: null, title: "Viva Nigeria / Witchcraft" }),
    ).toEqual({ album: true, by: "unknown" });
  });

  it("settles the rest with the main release, else keeps it", () => {
    expect(discographyAlbumCheck(master("Zombie"), 'Vinyl, 12", Single')).toEqual({
      album: false,
      by: "main_release",
    });
    expect(discographyAlbumCheck(master("Zombie"), "Vinyl, LP, Album")).toEqual({
      album: true,
      by: "main_release",
    });
    expect(discographyAlbumCheck(master("Gentleman"))).toEqual({ album: true, by: "unknown" });
  });

  it("finds the main release's format among the pressings", () => {
    expect(mainReleaseFormat(null)).toBeNull();
    expect(mainReleaseFormat({ main_release_id: 1, versions: [] })).toBeNull();
    expect(
      mainReleaseFormat({
        main_release_id: 2,
        versions: [
          { id: 1, format: "Vinyl, LP, Album" },
          { id: 2, format: 'Vinyl, 7", Single' },
        ],
      }),
    ).toBe('Vinyl, 7", Single');
    // Main release not on vinyl: any album pressing decides, else the first with a format.
    expect(
      mainReleaseFormat({
        main_release_id: 9,
        versions: [
          { id: 1, format: 'Vinyl, 7"' },
          { id: 2, format: "Vinyl, LP" },
        ],
      }),
    ).toBe("Vinyl, LP");
    expect(
      mainReleaseFormat({
        main_release_id: 9,
        versions: [{ id: 1 }, { id: 2, format: 'Vinyl, 7"' }],
      }),
    ).toBe('Vinyl, 7"');
    expect(mainReleaseFormat({ main_release_id: 9, versions: [{ id: 1 }] })).toBeNull();
  });
});
