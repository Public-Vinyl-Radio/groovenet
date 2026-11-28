import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getAlbumAbout = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/albumAboutService", () => ({ getAlbumAbout }));

import { GET } from "../route";

const about = {
  release_id: "1",
  friend_id: 6,
  parsed: true,
  pressing: null,
  credits: [],
  companies: [],
  notes: null,
};

const get = (query: string) =>
  GET(new NextRequest(`http://app/api/albums/1/about${query}`), {
    params: Promise.resolve({ releaseId: "1" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/albums/{releaseId}/about", () => {
  it("returns the album's facts for that library", async () => {
    getAlbumAbout.mockResolvedValue(about);
    const res = await get("?friend_id=6");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(about);
    expect(getAlbumAbout).toHaveBeenCalledWith("1", 6);
  });

  it("needs a valid friend_id", async () => {
    expect((await get("")).status).toBe(400);
    expect((await get("?friend_id=x")).status).toBe(400);
    expect(getAlbumAbout).not.toHaveBeenCalled();
  });

  it("404s an album the library doesn't hold and 500s a failure", async () => {
    getAlbumAbout.mockResolvedValueOnce(null);
    expect((await get("?friend_id=6")).status).toBe(404);
    getAlbumAbout.mockRejectedValueOnce(new Error("db"));
    const res = await get("?friend_id=6");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db" });
    getAlbumAbout.mockRejectedValueOnce("odd");
    expect((await get("?friend_id=6")).status).toBe(500);
  });
});
