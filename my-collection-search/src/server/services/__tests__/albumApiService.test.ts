import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
const albumRepository = vi.hoisted(() => ({
  getFriendUsernamesByIds: vi.fn(),
  getFirstAudioCoverByAlbumRefs: vi.fn(),
}));

const getMarketSummaries = vi.hoisted(() => vi.fn());
const getBandcampBadges = vi.hoisted(() => vi.fn());

vi.mock("@/lib/serverDb", () => ({ dbQuery }));
vi.mock("@/server/services/albumMarketService", () => ({ getMarketSummaries }));
vi.mock("@/server/services/albumBandcampService", () => ({ getBandcampBadges }));
vi.mock("@/server/repositories/albumRepository", () => ({ albumRepository }));

import { AlbumApiService } from "../albumApiService";

describe("AlbumApiService.searchAlbums", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    albumRepository.getFriendUsernamesByIds.mockResolvedValue(new Map());
    albumRepository.getFirstAudioCoverByAlbumRefs.mockResolvedValue(new Map());
    getMarketSummaries.mockResolvedValue(new Map());
    getBandcampBadges.mockResolvedValue(new Set());
  });

  it.each([
    ["lowest_price:asc", "ASC NULLS LAST", "this_lowest_price"],
    ["num_for_sale:desc", "DESC NULLS LAST", "this_num_for_sale"],
  ])(
    "sorts %s by the wanted pressing's Discogs numbers, only where the library tracks them (#1396)",
    async (sort, direction, column) => {
      dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: "0" }] });
      await new AlbumApiService().searchAlbums({ q: "", limit: 20, offset: 0, sort });
      const [sql] = dbQuery.mock.calls[0];
      expect(sql).toContain(`SELECT m.${column} FROM album_market m`);
      expect(sql).toContain("ls.track_market");
      expect(sql).toContain("a.ownership = 'wanted'");
      expect(sql).toContain(`) ${direction}, release_id ASC, friend_id ASC`);
    },
  );

  it("puts the market summary on wanted hits that have one (#1396)", async () => {
    const market = {
      num_for_sale: 3,
      lowest_price: 12.5,
      currency: "USD",
      repress_available: false,
      deal: true,
      checked_at: "2026-12-01T10:00:00.000Z",
    };
    getMarketSummaries.mockResolvedValue(new Map([["1:7", market]]));
    dbQuery
      .mockResolvedValueOnce({
        rows: [
          { release_id: "1", friend_id: 7, ownership: "wanted" },
          { release_id: "2", friend_id: 7, ownership: "wanted" },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ total: "2" }] });
    const result = await new AlbumApiService().searchAlbums({
      q: "",
      limit: 20,
      offset: 0,
      sort: "lowest_price:asc",
    });
    expect(result.hits[0]).toMatchObject({ release_id: "1", market });
    expect(result.hits[1]).not.toHaveProperty("market");
    expect(
      getMarketSummaries.mock.calls[0][0].map((h: { release_id: string }) => h.release_id),
    ).toEqual(["1", "2"]);
  });

  it("flags wanted hits with a confirmed Bandcamp LP in stock (#1397)", async () => {
    getBandcampBadges.mockResolvedValue(new Set(["1:7"]));
    dbQuery
      .mockResolvedValueOnce({
        rows: [
          { release_id: "1", friend_id: 7, ownership: "wanted" },
          { release_id: "2", friend_id: 7, ownership: "wanted" },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ total: "2" }] });
    const result = await new AlbumApiService().searchAlbums({
      q: "",
      limit: 20,
      offset: 0,
      sort: "title",
    });
    expect(result.hits[0]).toMatchObject({ release_id: "1", on_bandcamp: true });
    expect(result.hits[1]).not.toHaveProperty("on_bandcamp");
  });

  it("limits albums missing a shelf code to owned releases", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: "0" }] });
    await new AlbumApiService().searchAlbums({
      q: "",
      limit: 20,
      offset: 0,
      sort: "title:asc",
      missingLibraryIdentifier: true,
    });
    for (const [sql] of dbQuery.mock.calls) {
      expect(sql).toContain("a.library_identifier IS NULL");
      expect(sql).toContain("a.ownership = 'owned'");
    }
  });

  it("sorts recently added albums by their Groovenet creation time", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: "0" }] });

    await new AlbumApiService().searchAlbums({
      q: "",
      limit: 20,
      offset: 0,
      sort: "created_at:desc",
    });

    const [sql] = dbQuery.mock.calls[0];
    expect(sql).toContain("created_at DESC, release_id DESC, friend_id DESC");
  });

  it.each([
    ["year:desc", "DESC"],
    ["year:asc", "ASC"],
  ])("sorts %s by the original year, else the pressing year (#1338)", async (sort, dir) => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: "0" }] });

    await new AlbumApiService().searchAlbums({ q: "", limit: 20, offset: 0, sort });

    expect(dbQuery.mock.calls[0][0]).toContain(
      `COALESCE(a.original_year, album_pressing_year(a.year)) ${dir} NULLS LAST`,
    );
  });

  it.each([
    [undefined, "a.ownership IN ('owned', 'wanted')"],
    [["passed"] as const, "a.ownership IN ('passed')"],
  ])("filters by ownership %j, owned + wanted by default (#1384)", async (ownership, clause) => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: "0" }] });

    await new AlbumApiService().searchAlbums({
      q: "",
      limit: 20,
      offset: 0,
      sort: "created_at:desc",
      ownership: ownership ? [...ownership] : undefined,
    });

    expect(dbQuery.mock.calls[0][0]).toContain(clause);
    expect(dbQuery.mock.calls[1][0]).toContain(clause);
  });

  it("adds no ownership clause when every ownership is chosen (#1384)", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: "0" }] });

    await new AlbumApiService().searchAlbums({
      q: "",
      limit: 20,
      offset: 0,
      sort: "created_at:desc",
      ownership: ["owned", "wanted", "passed"],
    });

    expect(dbQuery.mock.calls[0][0]).not.toContain("a.ownership");
  });

  it("binds a year range into the query and its count (#1338)", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: "0" }] });

    await new AlbumApiService().searchAlbums({
      q: "",
      limit: 20,
      offset: 0,
      friendId: "6",
      sort: "year:asc",
      yearMin: 1955,
      yearMax: 1962,
    });

    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("COALESCE(a.original_year, album_pressing_year(a.year)) >= $2");
    expect(sql).toContain("COALESCE(a.original_year, album_pressing_year(a.year)) <= $3");
    expect(params).toEqual([6, 1955, 1962, 20, 0]);
    expect(dbQuery.mock.calls[1][1]).toEqual([6, 1955, 1962]);
  });

  it("binds a genre filter into the query and its count (#375)", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: "0" }] });
    const genreFilter = { ids: ["id-latin"], keys: ["latin"] };

    await new AlbumApiService().searchAlbums({
      q: "",
      limit: 20,
      offset: 0,
      friendId: "6",
      sort: "created_at:desc",
      genreFilter,
    });

    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain(
      "unnest(effective_album_taxonomy_values(a.release_id::text, a.friend_id, 'genres', a.genres) || effective_album_taxonomy_values(a.release_id::text, a.friend_id, 'styles', a.styles))",
    );
    expect(sql).toContain("tg.genre_id = ANY($3::uuid[])");
    expect(params).toEqual([6, ["latin"], ["id-latin"], 20, 0]);
    expect(dbQuery.mock.calls[1][1]).toEqual([6, ["latin"], ["id-latin"]]);
  });

  it("binds an artist filter into the query and its count (#709)", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: "0" }] });

    await new AlbumApiService().searchAlbums({
      q: "",
      limit: 20,
      offset: 0,
      friendId: "6",
      sort: "created_at:desc",
      artistIds: [9, 4],
    });

    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("aa.album_id = a.id AND aa.artist_id = ANY($2::int[])");
    expect(params).toEqual([6, [9, 4], 20, 0]);
    expect(dbQuery.mock.calls[1][1]).toEqual([6, [9, 4]]);
  });
});
