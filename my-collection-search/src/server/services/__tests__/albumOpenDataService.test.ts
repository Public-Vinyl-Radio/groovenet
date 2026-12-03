import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/server/repositories/albumOpenDataRepository", () => ({
  albumOpenDataRepository: {},
}));
import {
  AlbumContextError,
  getAlbumContext,
  setAlbumWikipediaHidden,
} from "../albumOpenDataService";

const repo = { get: vi.fn(), keyFor: vi.fn(), setWikipediaHidden: vi.fn() };
const key = { kind: "master" as const, id: 31598 };
const wiki = {
  lang: "en",
  title: "Abraxas (album)",
  description: null,
  extract: "Abraxas is the second studio album by Santana.",
  article_url: "https://en.wikipedia.org/wiki/Abraxas_(album)",
  revision_id: 1382784499,
  license: "CC BY-SA 4.0",
  license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
  hidden: false,
  fetched_at: new Date("2026-12-02T00:00:00Z"),
};
const row = {
  key,
  status: "matched" as const,
  fetched_at: new Date("2026-12-02T00:00:00Z"),
  wikipedia: wiki,
  external_ids: [],
  bandcamp_sources: [
    { name: "Santana", slug: "santana", urls: ["https://santana.bandcamp.com/"] },
    { name: "Santana", slug: "santana", urls: ["https://santana.bandcamp.com"] },
    { name: "Guest", slug: "guest", urls: ["https://en.wikipedia.org/wiki/Guest"] },
  ],
};
beforeEach(() => {
  vi.resetAllMocks();
  repo.get.mockResolvedValue(row);
  repo.keyFor.mockResolvedValue(key);
  repo.setWikipediaHidden.mockResolvedValue(true);
});

describe("getAlbumContext", () => {
  it("serialises dates and keeps each artist's Bandcamp link once, link only", async () => {
    const context = await getAlbumContext("1065960", 6, repo);
    expect(context).toMatchObject({
      release_id: "1065960",
      friend_id: 6,
      key,
      status: "matched",
      fetched_at: "2026-12-02T00:00:00.000Z",
      wikipedia: { fetched_at: "2026-12-02T00:00:00.000Z" },
      bandcamp: [{ name: "Santana", slug: "santana", url: "https://santana.bandcamp.com/" }],
    });
    expect(repo.get).toHaveBeenCalledWith("1065960", 6);
  });
  it("handles a never-matched album and a missing one", async () => {
    repo.get.mockResolvedValueOnce({
      ...row,
      status: null,
      fetched_at: null,
      wikipedia: { ...wiki, fetched_at: null },
      bandcamp_sources: [],
    });
    expect(await getAlbumContext("1", 6, repo)).toMatchObject({
      status: null,
      fetched_at: null,
      wikipedia: { fetched_at: null },
      bandcamp: [],
    });
    repo.get.mockResolvedValueOnce({ ...row, wikipedia: null });
    expect((await getAlbumContext("1", 6, repo)).wikipedia).toBeNull();
    repo.get.mockResolvedValueOnce(null);
    await expect(getAlbumContext("x", 6, repo)).rejects.toEqual(
      new AlbumContextError("Album not found", 404),
    );
  });
});

describe("setAlbumWikipediaHidden", () => {
  it("hides by the album's key and returns the fresh context", async () => {
    await setAlbumWikipediaHidden("1065960", 6, true, repo);
    expect(repo.setWikipediaHidden).toHaveBeenCalledWith(key, true);
    expect(repo.get).toHaveBeenCalledWith("1065960", 6);
  });
  it("404s an unknown album, a keyless one and one with no summary", async () => {
    repo.keyFor.mockResolvedValueOnce(undefined);
    await expect(setAlbumWikipediaHidden("x", 6, true, repo)).rejects.toMatchObject({
      status: 404,
      message: "Album not found",
    });
    repo.keyFor.mockResolvedValueOnce(null);
    await expect(setAlbumWikipediaHidden("x", 6, true, repo)).rejects.toMatchObject({
      message: "This album has no Wikipedia summary",
    });
    repo.setWikipediaHidden.mockResolvedValueOnce(false);
    await expect(setAlbumWikipediaHidden("x", 6, true, repo)).rejects.toMatchObject({
      status: 404,
    });
  });
});
