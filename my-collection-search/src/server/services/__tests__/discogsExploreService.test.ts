import { readFileSync } from "fs";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverDb", () => ({ dbQuery: vi.fn(), dbPool: {} }));
const logLookup = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/explorationService", () => ({
  explorationDismissedLookup: () => logLookup,
}));

import type {
  ArtistCacheRow,
  CachedListing,
  LibraryMatchRow,
  MasterRow,
  SearchCacheRow,
} from "@/server/repositories/discogsExploreRepository";
import type { LabelReleaseItem } from "@/lib/discogs/explore";
import {
  ExploreError,
  artistLibraryCounts,
  defaultExploreDeps,
  discogsStylesForGenre,
  getArtistDiscography,
  getArtistProfile,
  getLabelReleases,
  getMasterDetail,
  groupLabelReleases,
  libraryStatusFor,
  noDismissals,
  resolveArtistRef,
  resolveLabelRef,
  searchDiscogsMasters,
  setDismissedLookup,
  sortSearchItems,
  subjectKey,
  type ExploreDeps,
} from "../discogsExploreService";

const fixtureDir = path.join(__dirname, "../../../lib/discogs/__tests__/fixtures");
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(path.join(fixtureDir, name), "utf8"));

const NOW = new Date("2026-12-08T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const OWNER = 6;

/** An in-memory stand-in for `discogsExploreRepository`. */
function fakeRepo() {
  const state = {
    artists: new Map<number, ArtistCacheRow>(),
    labels: new Map<number, CachedListing<LabelReleaseItem>>(),
    searches: new Map<string, SearchCacheRow>(),
    masters: new Map<number, MasterRow>(),
    library: [] as LibraryMatchRow[],
    knownMasters: new Map<number, number>(),
    artistCounts: new Map<number, { owned: number; wanted: number; passed: number }>(),
    slugs: new Map<string, number>(),
    labelsInLibrary: [] as { label: string; release_ids: string[] }[],
  };
  const emptyMaster = (master_id: number): MasterRow => ({
    master_id,
    status: "listed",
    year: null,
    title: null,
    artist: null,
    artists: null,
    styles: null,
    genres: null,
    thumb: null,
    main_release_id: null,
    tracklist: null,
    num_for_sale: null,
    lowest_price: null,
    community_have: null,
    community_want: null,
    community_at: null,
    detail_fetched_at: null,
    versions: null,
    versions_fetched_at: null,
  });
  const repo = {
    getArtist: vi.fn(async (id: number) => state.artists.get(id) ?? null),
    saveArtistDiscography: vi.fn(async (id: number, listing, profile) => {
      const prev = state.artists.get(id);
      state.artists.set(id, {
        ...listing,
        fetched_at: NOW,
        profile: profile ?? prev?.profile ?? null,
        profile_fetched_at: profile ? NOW : (prev?.profile_fetched_at ?? null),
      });
    }),
    saveArtistProfile: vi.fn(async () => {}),
    getLabel: vi.fn(async (id: number) => state.labels.get(id) ?? null),
    saveLabel: vi.fn(async (id: number, listing) => {
      state.labels.set(id, { ...listing, fetched_at: NOW });
    }),
    getSearch: vi.fn(async (key: string) => state.searches.get(key) ?? null),
    saveSearch: vi.fn(async (key: string, _query, listing) => {
      state.searches.set(key, { query_key: key, ...listing, fetched_at: NOW });
    }),
    getMaster: vi.fn(async (id: number) => state.masters.get(id) ?? null),
    saveMasterDetail: vi.fn(async (d) => {
      state.masters.set(d.master_id, {
        ...(state.masters.get(d.master_id) ?? emptyMaster(d.master_id)),
        ...d,
        status: "found",
        detail_fetched_at: NOW,
      });
    }),
    saveMasterNotFound: vi.fn(async (id: number) => {
      state.masters.set(id, { ...emptyMaster(id), status: "not_found", detail_fetched_at: NOW });
    }),
    saveMasterVersions: vi.fn(async (id: number, versions) => {
      state.masters.set(id, { ...state.masters.get(id)!, versions, versions_fetched_at: NOW });
    }),
    upsertListedMasters: vi.fn(async () => {}),
    libraryMatches: vi.fn(async (friendId: number, masterIds: number[], releaseIds: number[]) =>
      state.library.filter(
        (r) =>
          r.friend_id === friendId &&
          ((r.master_id !== null && masterIds.includes(r.master_id)) ||
            releaseIds.map(String).includes(r.release_id)),
      ),
    ),
    mastersForReleases: vi.fn(async (ids: number[]) => {
      return new Map(
        ids.flatMap((id) =>
          state.knownMasters.has(id) ? [[id, state.knownMasters.get(id)!]] : [],
        ),
      );
    }),
    artistLibraryCounts: vi.fn(async (_f: number, ids: number[]) => {
      return new Map(
        ids.flatMap((id) =>
          state.artistCounts.has(id) ? [[id, state.artistCounts.get(id)!]] : [],
        ),
      );
    }),
    findArtistDiscogsIdBySlug: vi.fn(async (slug: string) => state.slugs.get(slug) ?? null),
    listLibraryLabels: vi.fn(async () => state.labelsInLibrary),
  };
  return { state, repo, emptyMaster };
}

let fake: ReturnType<typeof fakeRepo>;
let deps: ExploreDeps;
let log: ReturnType<typeof vi.fn<(message: string) => void>>;

const discogsError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

beforeEach(() => {
  fake = fakeRepo();
  log = vi.fn<(message: string) => void>();
  setDismissedLookup(noDismissals);
  deps = {
    ...defaultExploreDeps,
    repo: fake.repo as unknown as ExploreDeps["repo"],
    hasToken: () => true,
    now: () => NOW,
    ownerFriendId: async () => OWNER,
    getArtistReleasesPage: vi.fn(async () => fixture("explore/artist-releases.with-stats.json")),
    getLabelReleasesPage: vi.fn(async () => fixture("explore/label-releases.documented.json")),
    getArtistProfile: vi.fn(async () => fixture("artist_30724.json")),
    getLabelProfile: vi.fn(async () => fixture("explore/label-1.documented.json")),
    getMaster: vi.fn(async () => fixture("explore/master.documented.json")),
    getMasterVersions: vi.fn(async () => [
      { id: 66785, title: "Stardiver", format: "2xLP", label: "Dragonfly", country: "UK" },
      { id: 70000, released: "2020" },
    ]),
    searchPage: vi.fn(async () => fixture("explore/search-masters.documented.json")),
    masterYearSaved: vi.fn(async () => {}),
    readRelease: vi.fn(async () => null),
    log,
  };
});

const expectExploreError = async (promise: Promise<unknown>, code: string, status: number) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ExploreError);
  expect(error).toMatchObject({ code, status });
};

describe("every read", () => {
  it("needs the Discogs token", async () => {
    deps.hasToken = () => false;
    await expectExploreError(getArtistDiscography(1, {}, deps), "no_token", 409);
    await expectExploreError(getLabelReleases(1, {}, deps), "no_token", 409);
    await expectExploreError(searchDiscogsMasters({ style: "Dub" }, {}, deps), "no_token", 409);
    await expectExploreError(getMasterDetail(1, {}, deps), "no_token", 409);
    await expectExploreError(getArtistProfile(1, {}, deps), "no_token", 409);
    expect(deps.getArtistReleasesPage).not.toHaveBeenCalled();
  });

  it("turns a Discogs refusal into a 502 and rethrows anything else", async () => {
    deps.getMaster = vi.fn(async () => {
      throw discogsError(429);
    });
    await expectExploreError(getMasterDetail(1, {}, deps), "discogs", 502);
    deps.getMaster = vi.fn(async () => {
      throw discogsError(500);
    });
    await expect(getMasterDetail(1, {}, deps)).rejects.toThrow(
      "Discogs refused master 1 (HTTP 500)",
    );
    deps.getMaster = vi.fn(async () => {
      throw new Error("socket hang up");
    });
    await expect(getMasterDetail(1, {}, deps)).rejects.toThrow("socket hang up");
  });
});

describe("edge cases", () => {
  it("passes an exploration error from a dependency through unchanged", async () => {
    deps.getMaster = vi.fn(async () => {
      throw new ExploreError("invalid", "bad");
    });
    await expectExploreError(getMasterDetail(1, {}, deps), "invalid", 400);
  });

  it("keeps the last total when a page omits it, and names an artist with no rows", async () => {
    deps.getArtistReleasesPage = vi.fn(async () => ({ pagination: { pages: 1 }, releases: [] }));
    deps.getArtistProfile = vi.fn(async () => null);
    const result = await getArtistDiscography(5, {}, deps);
    expect(result.source.total_items).toBeNull();
    expect(result.artist.name).toBeNull();
  });

  it("serves a master row that lacks detail fields", async () => {
    fake.state.masters.set(7, {
      ...fake.emptyMaster(7),
      status: "found",
      detail_fetched_at: daysAgo(1),
      artists: [{ id: null, name: "Anon" }],
    });
    expect(await getMasterDetail(7, {}, deps)).toMatchObject({
      title: "",
      artist: "",
      styles: [],
      genres: [],
      tracklist: [],
      artists: [{ id: null, name: "Anon", library: null }],
    });
    fake.state.masters.set(8, {
      ...fake.emptyMaster(8),
      status: "found",
      detail_fetched_at: daysAgo(1),
    });
    expect((await getMasterDetail(8, {}, deps)).artists).toEqual([]);
  });
});

describe("getArtistDiscography", () => {
  it("fetches, caches and marks an artist's albums", async () => {
    fake.state.library = [
      { release_id: "1", friend_id: OWNER, ownership: "wanted", master_id: 23541 },
      { release_id: "371406", friend_id: OWNER, ownership: "passed", master_id: null },
    ];
    fake.state.artistCounts.set(30724, { owned: 2, wanted: 1, passed: 0 });
    const result = await getArtistDiscography(30724, {}, deps);

    expect(result.artist).toMatchObject({
      id: 30724,
      name: "Santana",
      library: { owned: 2, wanted: 1, passed: 0 },
    });
    expect(result.artist.urls.length).toBeGreaterThan(0);
    // The promo is not an album.
    expect(result.items.map((i) => i.id)).toEqual([23541, 31599]);
    expect(result.hidden).toEqual({ formats: 1, owned: 0 });
    expect(result.items[0].library).toEqual({
      status: "wanted",
      release_id: "1",
      friend_id: OWNER,
    });
    // No parsed master for that album: matched by the main release.
    expect(result.items[1].library.status).toBe("passed");
    expect(result.items[1].community).toEqual({ have: 52418, want: 6631 });
    expect(result.source).toMatchObject({ cached: false, pages_fetched: 5, truncated: true });
    expect(deps.getArtistReleasesPage).toHaveBeenCalledTimes(5);
    expect(fake.repo.upsertListedMasters).toHaveBeenCalledWith([
      expect.objectContaining({ master_id: 23541, community: { have: 31877, want: 4210 } }),
      expect.objectContaining({ master_id: 31599 }),
    ]);
  });

  it("re-uses the cache, unless stale, shallower than asked, or refresh is asked", async () => {
    await getArtistDiscography(30724, { maxPages: 2 }, deps);
    expect(deps.getArtistReleasesPage).toHaveBeenCalledTimes(2);

    const cached = await getArtistDiscography(30724, { maxPages: 2 }, deps);
    expect(cached.source.cached).toBe(true);
    expect(cached.artist.name).toBe("Santana");
    expect(deps.getArtistReleasesPage).toHaveBeenCalledTimes(2);

    await getArtistDiscography(30724, { maxPages: 3 }, deps);
    expect(deps.getArtistReleasesPage).toHaveBeenCalledTimes(5);
    // The profile was still fresh, so it was not asked again.
    expect(deps.getArtistProfile).toHaveBeenCalledTimes(1);

    await getArtistDiscography(30724, { maxPages: 3, refresh: true }, deps);
    expect(deps.getArtistReleasesPage).toHaveBeenCalledTimes(8);
    expect(deps.getArtistProfile).toHaveBeenCalledTimes(2);

    fake.state.artists.get(30724)!.fetched_at = daysAgo(31);
    await getArtistDiscography(30724, { maxPages: 3 }, deps);
    expect(deps.getArtistReleasesPage).toHaveBeenCalledTimes(11);
  });

  it("stops at the last page Discogs has", async () => {
    deps.getArtistReleasesPage = vi.fn(async () =>
      fixture("explore/artist-releases.documented.json"),
    );
    const result = await getArtistDiscography(1, { formats: "all" }, deps);
    expect(deps.getArtistReleasesPage).toHaveBeenCalledTimes(1);
    expect(result.source).toMatchObject({ truncated: false, pages_fetched: 1, total_items: 9 });
    expect(result.items).toHaveLength(3);
    expect(log).toHaveBeenCalledWith("artist 1: left out 1 not_main");
  });

  it("stops early when a later page vanishes", async () => {
    deps.getArtistReleasesPage = vi.fn(async (_id: number, page: number) =>
      page === 1 ? fixture("explore/artist-releases.with-stats.json") : null,
    );
    const result = await getArtistDiscography(1, {}, deps);
    expect(result.source).toMatchObject({ pages_fetched: 1, truncated: true });
  });

  it("hides owned albums on request, and marks nothing without a library", async () => {
    fake.state.library = [
      { release_id: "x", friend_id: OWNER, ownership: "owned", master_id: 31599 },
    ];
    const hidden = await getArtistDiscography(30724, { includeOwned: false }, deps);
    expect(hidden.items.map((i) => i.id)).toEqual([23541]);
    expect(hidden.hidden.owned).toBe(1);

    const none = await getArtistDiscography(30724, { friendId: null }, deps);
    expect(none.items.every((i) => i.library.status === null)).toBe(true);
    expect(none.artist.library).toEqual({ owned: 0, wanted: 0, passed: 0 });
  });

  it("refuses shared ids and unknown artists", async () => {
    await expectExploreError(getArtistDiscography(194, {}, deps), "shared_id", 400);
    expect(log).toHaveBeenCalledWith("artist 194 is a shared id (Various/Unknown); skipped");
    deps.getArtistReleasesPage = vi.fn(async () => null);
    await expectExploreError(getArtistDiscography(5, {}, deps), "not_found", 404);
  });

  it("falls back to the listing's artist name without a profile", async () => {
    deps.getArtistProfile = vi.fn(async () => null);
    const result = await getArtistDiscography(30724, {}, deps);
    expect(result.artist).toMatchObject({ name: "Santana", urls: [] });
  });

  it("marks results the exploration log dismissed (#1437)", async () => {
    const lookup = vi.fn(async () => new Set([subjectKey({ kind: "master", id: 31599 })]));
    setDismissedLookup(lookup);
    deps.dismissed = defaultExploreDeps.dismissed;
    const result = await getArtistDiscography(30724, {}, deps);
    expect(result.items.find((i) => i.id === 31599)?.dismissed).toBe(true);
    expect(result.items.find((i) => i.id === 23541)).not.toHaveProperty("dismissed");
    expect(lookup).toHaveBeenCalledWith(
      [
        { kind: "master", id: 23541 },
        { kind: "master", id: 31599 },
      ],
      OWNER,
    );
    setDismissedLookup(noDismissals);
    expect(await noDismissals([], null)).toEqual(new Set());
  });

  it("reads dismissals from the exploration log by default (#1437)", async () => {
    logLookup.mockResolvedValue(new Set(["master:23541"]));
    setDismissedLookup(null);
    deps.dismissed = defaultExploreDeps.dismissed;
    const result = await getArtistDiscography(30724, {}, deps);
    expect(result.items.find((i) => i.id === 23541)?.dismissed).toBe(true);
    expect(logLookup).toHaveBeenCalledWith(expect.any(Array), OWNER);
    setDismissedLookup(noDismissals);
  });
});

describe("getArtistProfile (#1430)", () => {
  it("returns the cached profile while fresh, else fetches and saves it", async () => {
    fake.state.artists.set(9, {
      name: "X",
      items: null,
      total_items: null,
      pages_fetched: 0,
      truncated: false,
      fetched_at: null,
      profile: { id: 9, name: "X", urls: ["https://x.bandcamp.com"] },
      profile_fetched_at: daysAgo(1),
    });
    expect(await getArtistProfile(9, {}, deps)).toEqual({
      id: 9,
      name: "X",
      urls: ["https://x.bandcamp.com"],
    });
    expect(deps.getArtistProfile).not.toHaveBeenCalled();

    const fresh = await getArtistProfile(9, { refresh: true }, deps);
    expect(fresh).toMatchObject({ id: 30724, name: "Santana" });
    expect(fake.repo.saveArtistProfile).toHaveBeenCalledWith(fresh);

    deps.getArtistProfile = vi.fn(async () => null);
    expect(await getArtistProfile(10, {}, deps)).toBeNull();
  });
});

describe("getLabelReleases", () => {
  it("groups releases to known masters and marks them", async () => {
    fake.state.knownMasters.set(2913, 7044);
    fake.state.library = [
      { release_id: "2914", friend_id: OWNER, ownership: "owned", master_id: null },
    ];
    const result = await getLabelReleases(1, { formats: "all" }, deps);
    expect(result.label).toEqual({ id: 1, name: "Planet E" });
    expect(result.items.map((i) => [i.kind, i.id, i.releases.map((r) => r.release_id)])).toEqual([
      ["release", 2801, [2801]],
      ["master", 7044, [2913, 2914]],
      ["release", 4400, [4400]],
    ]);
    expect(result.items[1].library).toEqual({
      status: "owned",
      release_id: "2914",
      friend_id: OWNER,
    });
    expect(log).toHaveBeenCalledWith("label 1: left out 1 various");

    const albums = await getLabelReleases(1, {}, deps);
    expect(albums.source.cached).toBe(true);
    expect(albums.items.map((i) => i.id)).toEqual([7044]);
    expect(albums.hidden.formats).toBe(2);
  });

  it("refuses shared labels by id or name, and unknown ones", async () => {
    await expectExploreError(getLabelReleases(750, {}, deps), "shared_id", 400);
    deps.getLabelProfile = vi.fn(async () => ({
      id: 12,
      name: "Not On Label (Fela Self-released)",
    }));
    await expectExploreError(getLabelReleases(12, {}, deps), "shared_id", 400);
    expect(deps.getLabelReleasesPage).not.toHaveBeenCalled();
    deps.getLabelProfile = vi.fn(async () => null);
    await expectExploreError(getLabelReleases(13, {}, deps), "not_found", 404);
  });

  it("keeps a group that has any album release, and sums its counts", () => {
    const base = { title: "T", artist: "A", catno: null, thumb: null };
    const groups = groupLabelReleases(
      [
        {
          ...base,
          release_id: 1,
          master_id: 9,
          year: 1999,
          format: "CD, Single",
          community: { have: 1, want: null },
        },
        {
          ...base,
          release_id: 2,
          master_id: 9,
          year: 1997,
          format: "LP, Album",
          thumb: "t",
          community: { have: 2, want: null },
        },
        {
          ...base,
          release_id: 3,
          master_id: null,
          year: null,
          format: null,
          community: { have: null, want: null },
        },
      ],
      new Map(),
    );
    expect(groups[0]).toMatchObject({
      year: 1997,
      thumb: "t",
      community: { have: 3, want: null },
    });
    expect(groups[1]).toMatchObject({ kind: "release", id: 3 });
  });
});

describe("searchDiscogsMasters", () => {
  it("needs a style or genre", async () => {
    await expectExploreError(searchDiscogsMasters({ country: "UK" }, {}, deps), "invalid", 400);
  });

  it("searches, caches by the normalised query and filters years locally", async () => {
    fake.state.library = [
      { release_id: "1", friend_id: OWNER, ownership: "owned", master_id: 62413 },
    ];
    const result = await searchDiscogsMasters(
      { style: "Afrobeat", year_from: 1970, year_to: 1979, sort: "want" },
      { maxPages: 1 },
      deps,
    );
    expect(deps.searchPage).toHaveBeenCalledTimes(1);
    expect((deps.searchPage as ReturnType<typeof vi.fn>).mock.calls[0][0].toString()).toBe(
      "type=master&style=Afrobeat&per_page=100&page=1",
    );
    expect(result.items.map((i) => i.master_id)).toEqual([62413]);
    expect(result.items[0].library.status).toBe("owned");
    // Tony Allen has no year, so it is outside any range.
    expect(result.hidden).toEqual({ formats: 0, owned: 0, years: 1 });
    expect(result.source).toMatchObject({ cached: false, truncated: true, total_items: 198 });
    expect(result.query).toEqual({
      style: "Afrobeat",
      genre: null,
      year_from: 1970,
      year_to: 1979,
      country: null,
      sort: "want",
    });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("left out 1 various"));
    expect(fake.repo.upsertListedMasters).toHaveBeenCalledWith([
      expect.objectContaining({ master_id: 62413, styles: ["Afrobeat"] }),
      expect.objectContaining({ master_id: 77001 }),
    ]);

    const again = await searchDiscogsMasters({ style: " afrobeat " }, { maxPages: 1 }, deps);
    expect(again.source.cached).toBe(true);
    expect(again.items).toHaveLength(2);
    expect(deps.searchPage).toHaveBeenCalledTimes(1);

    fake.state.searches.forEach((row) => (row.fetched_at = daysAgo(8)));
    await searchDiscogsMasters({ style: "Afrobeat" }, { maxPages: 1 }, deps);
    expect(deps.searchPage).toHaveBeenCalledTimes(2);
  });

  it("sorts by community counts, year or title, nulls last", () => {
    const row = (title: string, year: number | null, want: number | null, have: number | null) => ({
      master_id: 1,
      title,
      artist: "",
      year,
      styles: [],
      genres: [],
      country: null,
      format: null,
      label: null,
      thumb: null,
      community: { have, want },
    });
    const rows = [row("b", 1980, null, 5), row("a", null, 10, null), row("c", 1970, 3, 9)];
    expect(sortSearchItems(rows, "want").map((r) => r.title)).toEqual(["a", "c", "b"]);
    expect(sortSearchItems(rows, "have").map((r) => r.title)).toEqual(["c", "b", "a"]);
    expect(sortSearchItems(rows, "year").map((r) => r.title)).toEqual(["c", "b", "a"]);
    expect(sortSearchItems(rows, "title").map((r) => r.title)).toEqual(["a", "b", "c"]);
    expect(sortSearchItems(rows, "relevance")).toBe(rows);
  });
});

describe("getMasterDetail", () => {
  it("fetches a master, stores its year and returns it marked", async () => {
    fake.state.library = [
      { release_id: "66785", friend_id: OWNER, ownership: "wanted", master_id: null },
    ];
    fake.state.artistCounts.set(21849, { owned: 1, wanted: 0, passed: 0 });
    const result = await getMasterDetail(1000, {}, deps);
    expect(deps.masterYearSaved).toHaveBeenCalledWith(1000);
    expect(result).toMatchObject({
      master_id: 1000,
      title: "Stardiver",
      year: 1997,
      styles: ["Goa Trance"],
      main_release_id: 66785,
      artists: [
        { id: 21849, name: "Electric Universe", library: { owned: 1, wanted: 0, passed: 0 } },
      ],
      community: { have: null, want: null, seen_at: null },
      library: { status: "wanted", release_id: "66785" },
      versions: null,
      source: { cached: false },
    });
    expect(result.tracklist).toHaveLength(3);
  });

  it("serves the cache, with counts a listing left, and fetches versions once", async () => {
    await getMasterDetail(1000, {}, deps);
    Object.assign(fake.state.masters.get(1000)!, {
      community_have: 40,
      community_want: 12,
      community_at: daysAgo(2),
    });
    fake.state.library = [
      { release_id: "70000", friend_id: OWNER, ownership: "owned", master_id: null },
    ];
    const result = await getMasterDetail(1000, { includeVersions: true }, deps);
    expect(deps.getMaster).toHaveBeenCalledTimes(1);
    expect(result.source.cached).toBe(true);
    expect(result.community).toEqual({ have: 40, want: 12, seen_at: daysAgo(2).toISOString() });
    expect(result.versions).toEqual([
      expect.objectContaining({ release_id: 66785, format: "2xLP", released: null }),
      expect.objectContaining({
        release_id: 70000,
        title: null,
        library: expect.objectContaining({ status: "owned" }),
      }),
    ]);
    // The master matched by a pressing.
    expect(result.library.status).toBe("owned");

    await getMasterDetail(1000, { includeVersions: true }, deps);
    expect(deps.getMasterVersions).toHaveBeenCalledTimes(1);
    deps.getMasterVersions = vi.fn(async () => null);
    const gone = await getMasterDetail(1000, { includeVersions: true, refresh: true }, deps);
    expect(gone.versions).toEqual([]);
  });

  it("records a missing master and answers 404 from the cache after", async () => {
    deps.getMaster = vi.fn(async () => null);
    await expectExploreError(getMasterDetail(5, {}, deps), "not_found", 404);
    expect(fake.repo.saveMasterNotFound).toHaveBeenCalledWith(5);
    await expectExploreError(getMasterDetail(5, {}, deps), "not_found", 404);
    expect(deps.getMaster).toHaveBeenCalledTimes(1);
  });

  it("refetches a master only seen in a listing", async () => {
    fake.state.masters.set(1000, { ...fake.emptyMaster(1000), title: "Listed", community_have: 3 });
    const result = await getMasterDetail(1000, {}, deps);
    expect(deps.getMaster).toHaveBeenCalledTimes(1);
    expect(result.title).toBe("Stardiver");
    expect(result.community.have).toBe(3);
  });

  it("marks a dismissed master", async () => {
    setDismissedLookup(async () => new Set(["master:1000"]));
    deps.dismissed = defaultExploreDeps.dismissed;
    expect((await getMasterDetail(1000, {}, deps)).dismissed).toBe(true);
    setDismissedLookup(noDismissals);
  });
});

describe("library status", () => {
  it("prefers a master match, and owned over wanted over passed", async () => {
    fake.state.library = [
      { release_id: "1", friend_id: OWNER, ownership: "passed", master_id: 10 },
      { release_id: "2", friend_id: OWNER, ownership: "owned", master_id: 10 },
      { release_id: "3", friend_id: OWNER, ownership: "wanted", master_id: 10 },
      { release_id: "4", friend_id: OWNER, ownership: "wanted", master_id: null },
      { release_id: "5", friend_id: OWNER, ownership: "passed", master_id: null },
    ];
    const statuses = await libraryStatusFor(
      [
        { master_id: 10, release_ids: [4] },
        { master_id: 99, release_ids: [5, 4] },
        { master_id: null, release_ids: [5] },
        { master_id: null, release_ids: [] },
      ],
      OWNER,
      deps,
    );
    expect(statuses.map((s) => [s.status, s.release_id])).toEqual([
      ["owned", "2"],
      ["wanted", "4"],
      ["passed", "5"],
      [null, null],
    ]);
  });

  it("matches nothing without a library or refs", async () => {
    expect(await libraryStatusFor([{ master_id: 1, release_ids: [] }], null, deps)).toEqual([
      { status: null, release_id: null, friend_id: null },
    ]);
    expect(await libraryStatusFor([], OWNER, deps)).toEqual([]);
    expect(fake.repo.libraryMatches).not.toHaveBeenCalled();
    expect(await artistLibraryCounts([], OWNER, deps)).toEqual(new Map());
  });
});

describe("resolving refs", () => {
  it("takes a Discogs artist id or a library slug", async () => {
    fake.state.slugs.set("fela-kuti", 21234);
    expect(await resolveArtistRef("30724", deps)).toBe(30724);
    expect(await resolveArtistRef(" Fela-Kuti ", deps)).toBe(21234);
    await expectExploreError(resolveArtistRef("nobody", deps), "not_found", 404);
  });

  it("takes a Discogs label id, or a library label's name or slug read from a saved release", async () => {
    fake.state.labelsInLibrary = [
      { label: "Planet E", release_ids: ["11", "12"] },
      { label: "Strut", release_ids: ["20"] },
    ];
    deps.readRelease = vi.fn(async (_f: number, releaseId: string) =>
      releaseId === "12"
        ? {
            labels: [
              { name: "Other", id: 3 },
              { name: "Planet E", id: 1 },
            ],
          }
        : null,
    );
    expect(await resolveLabelRef("1", null, deps)).toBe(1);
    expect(await resolveLabelRef("planet-e", null, deps)).toBe(1);
    expect(await resolveLabelRef("Planet E", 7, deps)).toBe(1);
    expect(deps.readRelease).toHaveBeenCalledWith(7, "11");
    await expectExploreError(resolveLabelRef("strut", null, deps), "not_found", 404);
    await expectExploreError(resolveLabelRef("unknown", null, deps), "not_found", 404);
    await expectExploreError(resolveLabelRef("!!!", null, deps), "not_found", 404);
    deps.ownerFriendId = async () => null;
    await expectExploreError(resolveLabelRef("planet-e", null, deps), "not_found", 404);
  });
});

describe("discogsStylesForGenre", () => {
  it("maps a genre by id or slug, and is null for an unknown one", async () => {
    const listTaxonomyNodes = vi.fn(async () => [
      {
        id: "g1",
        name: "Funk / Soul",
        slug: "funk-soul",
        parent_id: null,
        source: "discogs" as const,
        aliases: [],
      },
      {
        id: "g2",
        name: "Afrobeat",
        slug: "afrobeat",
        parent_id: "g1",
        source: "discogs" as const,
        aliases: [],
      },
    ]);
    expect(await discogsStylesForGenre("afrobeat", { listTaxonomyNodes })).toMatchObject({
      discogs_genres: [],
      discogs_styles: ["Afrobeat"],
    });
    expect((await discogsStylesForGenre("g1", { listTaxonomyNodes }))?.discogs_genres).toEqual([
      "Funk / Soul",
    ]);
    expect(await discogsStylesForGenre("nope", { listTaxonomyNodes })).toBeNull();
  });
});
