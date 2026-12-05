import { beforeEach, describe, expect, it, vi } from "vitest";

const httpMock = vi.hoisted(() => vi.fn());
vi.mock("./http", () => ({ http: httpMock }));

import {
  fetchAlbumMetadata,
  fetchAppleMusicAISearch,
  fetchYouTubeMusicSearch,
  matchAppleMusicAlbum,
} from "./aiService";

const post = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

beforeEach(() => {
  httpMock.mockReset();
  httpMock.mockResolvedValue({ ok: true });
});

describe("aiService", () => {
  it("searches YouTube Music", async () => {
    await expect(fetchYouTubeMusicSearch({ title: "T", artist: "A" })).resolves.toEqual({
      ok: true,
    });
    expect(httpMock).toHaveBeenCalledWith(
      "/api/providers/youtube/music-search",
      post({ title: "T", artist: "A" }),
    );
  });

  it("searches Apple Music", async () => {
    await fetchAppleMusicAISearch({ title: "T", artist: "A", album: "B" });
    expect(httpMock).toHaveBeenCalledWith(
      "/api/providers/apple-music/search",
      post({ title: "T", artist: "A", album: "B" }),
    );
  });

  it("asks for a whole album's AI metadata in one request (#1390)", async () => {
    const args = { friend_id: 6, track_ids: ["1-A1", "1-A2"], prompt: "P" };
    await fetchAlbumMetadata(args);
    expect(httpMock).toHaveBeenCalledWith("/api/providers/openai/album-metadata", post(args));
  });

  it("matches an album on Apple Music (#1390)", async () => {
    const args = { artist: "A", album: "B", tracks: [{ track_id: "1-A1", title: "T" }] };
    await matchAppleMusicAlbum(args);
    expect(httpMock).toHaveBeenCalledWith("/api/providers/apple-music/album-match", post(args));
  });
});
