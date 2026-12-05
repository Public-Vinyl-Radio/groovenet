import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
const albumRepository = vi.hoisted(() => ({
  getFriendUsernamesByIds: vi.fn(),
  getFirstAudioCoverByAlbumRefs: vi.fn(),
}));

vi.mock("@/lib/serverDb", () => ({ dbQuery }));
vi.mock("@/server/repositories/albumRepository", () => ({ albumRepository }));

import { AlbumApiService } from "../albumApiService";

describe("AlbumApiService.searchAlbums", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    albumRepository.getFriendUsernamesByIds.mockResolvedValue(new Map());
    albumRepository.getFirstAudioCoverByAlbumRefs.mockResolvedValue(new Map());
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
