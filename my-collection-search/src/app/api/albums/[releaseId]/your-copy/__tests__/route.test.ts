import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getAlbumYourCopy = vi.hoisted(() => vi.fn());
const resolveViewer = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/albumYourCopyService", () => ({ getAlbumYourCopy }));
vi.mock("@/server/auth/viewer", () => ({ resolveViewer }));

import { GET } from "../route";

const result = {
  release_id: "1",
  friend_id: 6,
  events: [],
  copies: [],
  playlists: [],
  spin_count: 0,
};

const get = (query: string) =>
  GET(new NextRequest(`http://app/api/albums/1/your-copy${query}`), {
    params: Promise.resolve({ releaseId: "1" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveViewer.mockResolvedValue({ id: "viewer-1" });
});

describe("GET /api/albums/{releaseId}/your-copy", () => {
  it("returns the summary as the requesting profile sees it", async () => {
    getAlbumYourCopy.mockResolvedValue(result);
    const res = await get("?friend_id=6");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    expect(getAlbumYourCopy).toHaveBeenCalledWith("1", 6, "viewer-1");
  });

  it("needs a valid friend_id", async () => {
    expect((await get("")).status).toBe(400);
    expect((await get("?friend_id=x")).status).toBe(400);
    expect(getAlbumYourCopy).not.toHaveBeenCalled();
  });

  it("404s an album the library doesn't hold and 500s a failure", async () => {
    getAlbumYourCopy.mockResolvedValueOnce(null);
    expect((await get("?friend_id=6")).status).toBe(404);
    getAlbumYourCopy.mockRejectedValueOnce(new Error("db"));
    const res = await get("?friend_id=6");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db" });
    getAlbumYourCopy.mockRejectedValueOnce("odd");
    expect((await get("?friend_id=6")).status).toBe(500);
  });
});
