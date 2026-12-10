import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

import { artistBandcampRepository as repo } from "../artistBandcampRepository";

beforeEach(() => vi.resetAllMocks());

describe("artistBandcampRepository (#1430)", () => {
  it("reads a row by address, or null", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ bandcamp_url: "u", releases: [] }] });
    expect(await repo.get("https://a.bandcamp.com/music")).toEqual({
      bandcamp_url: "u",
      releases: [],
    });
    expect(dbQuery.mock.calls[0][1]).toEqual(["https://a.bandcamp.com/music"]);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.get("x")).toBeNull();
  });

  it("saves a good read as JSON, clearing the failure", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    await repo.saveReleases("u", [
      { title: "T", url: "x", kind: "album", cover_url: null, year: null, artist: null },
    ]);
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toMatch(/failed_at = NULL, last_error = NULL/);
    expect(JSON.parse(params[1])).toHaveLength(1);
  });

  it("records a failure without touching the list", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    await repo.markFailed("u", "boom");
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).not.toMatch(/releases\s*=/);
    expect(params).toEqual(["u", "boom"]);
  });

  it("lists the library's albums credited to a Discogs artist", async () => {
    const rows = [{ release_id: "1", title: "A", ownership: "owned" }];
    dbQuery.mockResolvedValue({ rows });
    expect(await repo.libraryAlbums(7, 99)).toEqual(rows);
    expect(dbQuery.mock.calls[0][1]).toEqual([7, 99]);
  });
});
