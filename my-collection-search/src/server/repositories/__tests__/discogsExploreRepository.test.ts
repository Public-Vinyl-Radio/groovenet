import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

import { DiscogsExploreRepository } from "../discogsExploreRepository";

// Control flow, parameters and row mapping. The SQL runs against real
// Postgres in discogsExplore.integration.test.ts (`just db-test discogsExplore`).

const repo = new DiscogsExploreRepository();
const sql = (call = 0) => dbQuery.mock.calls[call][0] as string;
const params = (call = 0) => dbQuery.mock.calls[call][1] as unknown[];

const listing = { name: "N", items: [], total_items: 3, pages_fetched: 1, truncated: false };
const detail = {
  master_id: 1000,
  title: "Stardiver",
  artist: "EU",
  artists: [{ id: 1, name: "EU" }],
  year: 1997,
  styles: ["Goa Trance"],
  genres: ["Electronic"],
  tracklist: [],
  main_release_id: 66785,
  thumb: null,
  num_for_sale: 9,
  lowest_price: 9.36,
};

beforeEach(() => {
  vi.resetAllMocks();
  dbQuery.mockResolvedValue({ rows: [] });
});

describe("cache rows", () => {
  it("reads null for a missing artist, label, search or master", async () => {
    expect(await repo.getArtist(1)).toBeNull();
    expect(await repo.getLabel(1)).toBeNull();
    expect(await repo.getSearch("k")).toBeNull();
    expect(await repo.getMaster(1)).toBeNull();
  });

  it("returns stored rows, with numeric ids and prices as numbers", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ name: "A", items: [] }] });
    expect(await repo.getArtist(1)).toEqual({ name: "A", items: [] });
    dbQuery.mockResolvedValueOnce({ rows: [{ name: "L" }] });
    expect(await repo.getLabel(1)).toEqual({ name: "L" });
    dbQuery.mockResolvedValueOnce({ rows: [{ query_key: "k" }] });
    expect(await repo.getSearch("k")).toEqual({ query_key: "k" });
    dbQuery.mockResolvedValueOnce({
      rows: [
        { master_id: "1000", main_release_id: "66785", lowest_price: "9.36", status: "found" },
      ],
    });
    expect(await repo.getMaster(1000)).toEqual({
      master_id: 1000,
      main_release_id: 66785,
      lowest_price: 9.36,
      status: "found",
    });
    dbQuery.mockResolvedValueOnce({
      rows: [{ master_id: "5", main_release_id: null, lowest_price: null }],
    });
    expect(await repo.getMaster(5)).toMatchObject({ main_release_id: null, lowest_price: null });
  });

  it("saves a discography with or without its profile", async () => {
    await repo.saveArtistDiscography(7, listing, { id: 7, name: "A", urls: [] });
    expect(params()).toEqual([7, "N", "[]", 3, 1, false, '{"id":7,"name":"A","urls":[]}']);
    await repo.saveArtistDiscography(7, listing, null);
    expect(params(1)[6]).toBeNull();
    await repo.saveArtistProfile({ id: 7, name: "A", urls: ["https://a"] });
    expect(params(2)).toEqual([7, "A", '{"id":7,"name":"A","urls":["https://a"]}']);
  });

  it("saves a label, and a search with retention", async () => {
    await repo.saveLabel(1, listing);
    expect(params()).toEqual([1, "N", "[]", 3, 1, false]);
    await repo.saveSearch("k", { style: "Dub" }, listing);
    expect(params(1)).toEqual(["k", '{"style":"Dub"}', "[]", 3, 1, false]);
    expect(sql(2)).toContain("DELETE FROM discogs_search_cache");
    expect(params(2)).toEqual([90]);
  });

  it("saves a master's detail as found, a 404 as not_found, and its versions", async () => {
    await repo.saveMasterDetail(detail);
    expect(sql()).toContain("'found'");
    expect(params()).toEqual([
      1000,
      1997,
      "Stardiver",
      "EU",
      '[{"id":1,"name":"EU"}]',
      ["Goa Trance"],
      ["Electronic"],
      null,
      66785,
      "[]",
      9,
      9.36,
    ]);
    await repo.saveMasterNotFound(5);
    expect(params(1)).toEqual([5]);
    await repo.saveMasterVersions(1000, [{ id: 1 }]);
    expect(params(2)).toEqual([1000, '[{"id":1}]']);
  });

  it("records listed masters once each, and nothing for an empty list", async () => {
    await repo.upsertListedMasters([]);
    expect(dbQuery).not.toHaveBeenCalled();
    const m = {
      master_id: 1,
      title: "T",
      artist: "A",
      styles: null,
      genres: null,
      thumb: null,
      community: { have: 2, want: 3 },
    };
    await repo.upsertListedMasters([m, { ...m, title: "dup" }]);
    expect(sql()).toContain("'listed'");
    expect(JSON.parse(params()[0] as string)).toEqual([
      {
        master_id: 1,
        title: "dup",
        artist: "A",
        styles: null,
        genres: null,
        thumb: null,
        have: 2,
        want: 3,
      },
    ]);
  });
});

describe("library reads", () => {
  it("matches albums by master or release in one library", async () => {
    expect(await repo.libraryMatches(6, [], [])).toEqual([]);
    expect(dbQuery).not.toHaveBeenCalled();
    dbQuery.mockResolvedValueOnce({
      rows: [
        { release_id: "1", friend_id: 6, ownership: "owned", master_id: "10" },
        { release_id: "2", friend_id: 6, ownership: "wanted", master_id: null },
      ],
    });
    expect(await repo.libraryMatches(6, [10], [2])).toEqual([
      { release_id: "1", friend_id: 6, ownership: "owned", master_id: 10 },
      { release_id: "2", friend_id: 6, ownership: "wanted", master_id: null },
    ]);
    expect(params()).toEqual([6, [10], ["2"]]);
  });

  it("finds masters for releases and artist counts", async () => {
    expect(await repo.mastersForReleases([])).toEqual(new Map());
    expect(await repo.artistLibraryCounts(6, [])).toEqual(new Map());
    expect(dbQuery).not.toHaveBeenCalled();
    dbQuery.mockResolvedValueOnce({ rows: [{ release_id: "2913", master_id: "7044" }] });
    expect(await repo.mastersForReleases([2913])).toEqual(new Map([[2913, 7044]]));
    dbQuery.mockResolvedValueOnce({
      rows: [{ discogs_artist_id: "30724", owned: 2, wanted: 1, passed: 0 }],
    });
    expect(await repo.artistLibraryCounts(6, [30724])).toEqual(
      new Map([[30724, { owned: 2, wanted: 1, passed: 0 }]]),
    );
  });

  it("resolves an artist slug and lists library labels", async () => {
    expect(await repo.findArtistDiscogsIdBySlug("x")).toBeNull();
    dbQuery.mockResolvedValueOnce({ rows: [{ discogs_artist_id: "21234" }] });
    expect(await repo.findArtistDiscogsIdBySlug("fela-kuti")).toBe(21234);
    dbQuery.mockResolvedValueOnce({ rows: [{ label: "Strut", release_ids: ["1"] }] });
    expect(await repo.listLibraryLabels(6)).toEqual([{ label: "Strut", release_ids: ["1"] }]);
    expect(params(2)).toEqual([6]);
  });
});

describe("masterPressings (#1438)", () => {
  beforeEach(() => dbQuery.mockReset());

  it("asks nothing for no masters, and maps stored pressings by master", async () => {
    expect((await repo.masterPressings([])).size).toBe(0);
    expect(dbQuery).not.toHaveBeenCalled();
    const versions = [{ release_id: 5, format: "Vinyl, LP, Album" }];
    dbQuery.mockResolvedValueOnce({
      rows: [
        { master_id: "7", main_release_id: "5", versions },
        { master_id: "8", main_release_id: null, versions: [] },
      ],
    });
    const map = await repo.masterPressings([7, 8]);
    expect(params()).toEqual([[7, 8]]);
    expect(sql()).toContain("versions IS NOT NULL");
    expect(map.get(7)).toEqual({ main_release_id: 5, versions });
    expect(map.get(8)).toEqual({ main_release_id: null, versions: [] });
  });
});
