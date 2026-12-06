import { beforeEach, describe, expect, it, vi } from "vitest";

const httpMock = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", () => ({ http: httpMock }));

import {
  getAlbumAbout,
  getAlbumContext,
  getAlbumYourCopy,
  getAlbumMarket,
  refreshAlbumMarket,
  refreshAlbumBandcamp,
  decideAlbumBandcamp,
  searchAlbums,
  updateAlbumWikipedia,
  getAlbumExtractedFacts,
  updateAlbumExtractedFact,
  listAlbumPromotions,
  getAlbumPromotion,
  promoteAlbumPromotion,
  keepAlbumPromotion,
} from "./albums";

describe("searchAlbums", () => {
  beforeEach(() => httpMock.mockReset().mockResolvedValue({ hits: [] }));

  it("repeats genre for each slug (#375)", async () => {
    await searchAlbums({ q: "blue", friend_id: 6, genre: ["latin", "jazz"] });
    const params = new URLSearchParams(String(httpMock.mock.calls[0][0]).split("?")[1]);
    expect(params.get("q")).toBe("blue");
    expect(params.getAll("genre")).toEqual(["latin", "jazz"]);
  });

  it("repeats artist for each slug (#709)", async () => {
    await searchAlbums({ artist: ["meridian-brothers", "4"] });
    const params = new URLSearchParams(String(httpMock.mock.calls[0][0]).split("?")[1]);
    expect(params.getAll("artist")).toEqual(["meridian-brothers", "4"]);
  });

  it("sends a year range when set (#1338)", async () => {
    await searchAlbums({ year_min: 1955, year_max: 1962 });
    const params = new URLSearchParams(String(httpMock.mock.calls[0][0]).split("?")[1]);
    expect(params.get("year_min")).toBe("1955");
    expect(params.get("year_max")).toBe("1962");
  });

  it("sends ownership as one comma list, and nothing by default (#1384)", async () => {
    await searchAlbums({ ownership: ["owned", "passed"] });
    let params = new URLSearchParams(String(httpMock.mock.calls[0][0]).split("?")[1]);
    expect(params.get("ownership")).toBe("owned,passed");
    await searchAlbums({ ownership: [] });
    params = new URLSearchParams(String(httpMock.mock.calls[1][0]).split("?")[1]);
    expect(params.has("ownership")).toBe(false);
  });

  it("sends no genre without one", async () => {
    await searchAlbums({});
    expect(httpMock.mock.calls[0][0]).toBe("/api/albums");
  });

  it("sends include_similar, similar_limit and similar_exclude when set (#485)", async () => {
    await searchAlbums({
      genre: ["cumbia"],
      include_similar: true,
      similar_limit: 3,
      similar_exclude: ["id-porro", "id-chicha"],
    });
    const params = new URLSearchParams(String(httpMock.mock.calls[0][0]).split("?")[1]);
    expect(params.get("include_similar")).toBe("1");
    expect(params.get("similar_limit")).toBe("3");
    expect(params.getAll("similar_exclude")).toEqual(["id-porro", "id-chicha"]);
  });

  it("omits include_similar, similar_limit and similar_exclude when unset", async () => {
    await searchAlbums({ genre: ["cumbia"] });
    const params = new URLSearchParams(String(httpMock.mock.calls[0][0]).split("?")[1]);
    expect(params.has("include_similar")).toBe(false);
    expect(params.has("similar_limit")).toBe(false);
    expect(params.has("similar_exclude")).toBe(false);
  });
});

it("deleteAlbum DELETEs the release, scoped to a friend", async () => {
  httpMock.mockReset().mockResolvedValue({ success: true });
  const { deleteAlbum } = await import("./albums");
  await deleteAlbum("r1", 7);
  expect(httpMock).toHaveBeenCalledWith("/api/albums/r1?friend_id=7", { method: "DELETE" });
});

it("transports empty selections and reset without converting them to omissions", async () => {
  const { updateAlbum, upsertAlbumWithTracks } = await import("./albums");
  await updateAlbum({
    release_id: "r",
    friend_id: 7,
    genre_override_ids: [],
    style_override_ids: null,
  });
  expect(JSON.parse(httpMock.mock.calls.at(-1)![1].body)).toMatchObject({
    genre_override_ids: [],
    style_override_ids: null,
  });
  await upsertAlbumWithTracks({
    release_id: "r",
    friend_id: 7,
    album: { title: "Album", artist: "Artist", genre_override_ids: null, style_override_ids: [] },
    tracks: [],
  });
  const form = httpMock.mock.calls.at(-1)![1].body as FormData;
  expect(JSON.parse(form.get("album") as string)).toMatchObject({
    genre_override_ids: null,
    style_override_ids: [],
  });
});

describe("getAlbumAbout (#1331)", () => {
  it("reads one album's facts for a library", async () => {
    httpMock.mockReset().mockResolvedValue({ parsed: true });
    expect(await getAlbumAbout("1/2", 6)).toEqual({ parsed: true });
    expect(httpMock).toHaveBeenCalledWith("/api/albums/1%2F2/about?friend_id=6", { method: "GET" });
  });
});

describe("album context (#1371)", () => {
  it("reads one album's context and hides its Wikipedia summary", async () => {
    httpMock.mockReset().mockResolvedValue({ status: "matched" });
    expect(await getAlbumContext("1/2", 6)).toEqual({ status: "matched" });
    expect(httpMock).toHaveBeenCalledWith("/api/albums/1%2F2/context?friend_id=6", {
      method: "GET",
    });
    await updateAlbumWikipedia("1/2", 6, true);
    expect(httpMock).toHaveBeenLastCalledWith("/api/albums/1%2F2/wikipedia?friend_id=6", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hidden: true }),
    });
  });
});

describe("getAlbumYourCopy (#1332)", () => {
  it("reads one album's history for a library", async () => {
    httpMock.mockReset().mockResolvedValue({ events: [] });
    expect(await getAlbumYourCopy("1/2", 6)).toEqual({ events: [] });
    expect(httpMock).toHaveBeenCalledWith("/api/albums/1%2F2/your-copy?friend_id=6", {
      method: "GET",
    });
  });
});

describe("where to buy (#1396)", () => {
  it("reads the stored prices, and asks for a refresh", async () => {
    httpMock.mockReset().mockResolvedValue({ enabled: true });
    expect(await getAlbumMarket("1/2", 6)).toEqual({ enabled: true });
    expect(httpMock).toHaveBeenLastCalledWith("/api/albums/1%2F2/market?friend_id=6", {
      method: "GET",
    });
    httpMock.mockResolvedValue({ status: "queued" });
    expect(await refreshAlbumMarket("1/2", 6)).toEqual({ status: "queued" });
    expect(httpMock).toHaveBeenLastCalledWith("/api/albums/1%2F2/market?friend_id=6", {
      method: "POST",
    });
  });
});

describe("Bandcamp lookup (#1397)", () => {
  beforeEach(() => httpMock.mockReset().mockResolvedValue({}));
  it("asks for a lookup and sends the owner's decision", async () => {
    httpMock.mockResolvedValue({ status: "queued" });
    expect(await refreshAlbumBandcamp("1/2", 6)).toEqual({ status: "queued" });
    expect(httpMock).toHaveBeenLastCalledWith("/api/albums/1%2F2/bandcamp?friend_id=6", {
      method: "POST",
    });
    await decideAlbumBandcamp("1/2", 6, "reject");
    expect(httpMock).toHaveBeenLastCalledWith("/api/albums/1%2F2/bandcamp?friend_id=6", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reject" }),
    });
  });
});

describe("extracted facts (#1334)", () => {
  beforeEach(() => httpMock.mockReset().mockResolvedValue({}));
  it("reads and changes one fact", async () => {
    await getAlbumExtractedFacts("1/2", 6);
    expect(httpMock).toHaveBeenLastCalledWith("/api/albums/1%2F2/extracted-facts?friend_id=6", {
      method: "GET",
    });
    await updateAlbumExtractedFact("1/2", 6, 3, { value: null });
    expect(httpMock).toHaveBeenLastCalledWith("/api/albums/1%2F2/extracted-facts/3?friend_id=6", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: null }),
    });
  });
});

describe("album promotions (#1387)", () => {
  beforeEach(() => httpMock.mockReset());

  it("lists for a library, optionally one album", async () => {
    httpMock.mockResolvedValue({ promotions: [{ id: 1 }] });
    expect(await listAlbumPromotions(6)).toEqual([{ id: 1 }]);
    expect(httpMock.mock.calls[0][0]).toBe("/api/albums/promotions?friend_id=6");
    await listAlbumPromotions(6, "W 1");
    expect(httpMock.mock.calls[1][0]).toBe("/api/albums/promotions?friend_id=6&release_id=W+1");
  });

  it("gets, promotes with fixes and keeps", async () => {
    httpMock.mockResolvedValue({});
    await getAlbumPromotion(3);
    expect(httpMock.mock.calls[0]).toEqual(["/api/albums/promotions/3", { method: "GET" }]);
    await promoteAlbumPromotion(3, [{ from: "a", to: null }]);
    expect(httpMock.mock.calls[1][0]).toBe("/api/albums/promotions/3/promote");
    expect(JSON.parse(httpMock.mock.calls[1][1].body)).toEqual({
      pairs: [{ from: "a", to: null }],
    });
    await keepAlbumPromotion(3);
    expect(httpMock.mock.calls[2]).toEqual(["/api/albums/promotions/3/keep", { method: "POST" }]);
  });
});
