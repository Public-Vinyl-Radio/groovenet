import { describe, expect, it, vi } from "vitest";

const httpMock = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", () => ({ http: httpMock }));

import { fetchArtistLetters, fetchArtistPage, listArtists } from "./artists";

describe("fetchArtistPage", () => {
  it("requests an artist's page, scoped to a friend when given one", async () => {
    httpMock.mockResolvedValue({ artist: { slug: "a&b" } });

    await expect(fetchArtistPage("a&b", 6)).resolves.toEqual({ artist: { slug: "a&b" } });
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists/a%26b?friend_id=6");

    await fetchArtistPage("los-mirlos");
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists/los-mirlos");
  });
});

describe("listArtists (#709)", () => {
  it("asks for the whole list without parameters", async () => {
    httpMock.mockResolvedValue({ items: [] });
    await listArtists();
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists");
  });

  it("sends the words, letter, collection and paging it is given", async () => {
    await listArtists({ q: "mir los", letter: "#", friend_id: 6, limit: 100, offset: 200 });
    const path = String(httpMock.mock.calls.at(-1)![0]);
    const params = new URLSearchParams(path.split("?")[1]);
    expect(path.startsWith("/api/artists?")).toBe(true);
    expect(Object.fromEntries(params)).toEqual({
      q: "mir los",
      letter: "#",
      friend_id: "6",
      limit: "100",
      offset: "200",
    });
    // The first page sends no offset.
    await listArtists({ q: "x", offset: 0 });
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists?q=x");
  });
});

describe("fetchArtistLetters (#1116)", () => {
  it("asks for the letter counts, scoped to a friend when given one", async () => {
    httpMock.mockResolvedValue({ letters: [], total: 0 });
    await fetchArtistLetters();
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists/letters");
    await fetchArtistLetters(6);
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists/letters?friend_id=6");
  });
});

describe("artist edits", () => {
  it("updates a bio and uploads multipart image", async () => {
    const { updateArtistBio, uploadArtistImage } = await import("./artists");
    await updateArtistBio("a/b", "");
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists/a%2Fb/about", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: '{"bio":""}',
    });
    await uploadArtistImage("a/b", new File(["image"], "a.png", { type: "image/png" }));
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists/a%2Fb/image", {
      method: "POST",
      body: expect.any(FormData),
    });
  });
});

describe("artist open-data edits", () => {
  it("chooses an image and hides the Wikipedia summary", async () => {
    const { chooseArtistImage, updateArtistWikipedia } = await import("./artists");
    await chooseArtistImage("a/b", "commons");
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists/a%2Fb/image/choice", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: '{"choice":"commons"}',
    });
    await updateArtistWikipedia("a", true);
    expect(httpMock).toHaveBeenLastCalledWith("/api/artists/a/wikipedia", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: '{"hidden":true}',
    });
  });
});
