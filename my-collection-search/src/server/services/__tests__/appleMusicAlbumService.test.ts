import { describe, expect, it, vi } from "vitest";
import { AppleMusicAlbumService } from "../appleMusicAlbumService";

const album = (id: string, name: string, artistName: string, trackCount = 2) => ({
  id,
  attributes: { name, artistName, trackCount, url: `https://music/${id}`, artwork: { url: "art" } },
});
const song = (id: string, name: string, trackNumber: number, ms: number, discNumber = 1) => ({
  id,
  type: "songs",
  attributes: {
    name,
    artistName: "Artist",
    albumName: "Album",
    url: `https://music/song/${id}`,
    durationInMillis: ms,
    isrc: `ISRC${id}`,
    trackNumber,
    discNumber,
  },
});
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

const REQUEST = {
  artist: "Artist",
  album: "Album",
  tracks: [
    { track_id: "1-A1", title: "First", duration_seconds: 200 },
    { track_id: "1-A2", title: "Second", duration_seconds: null },
    { track_id: "1-B1", title: "Not On Apple" },
  ],
};

describe("AppleMusicAlbumService", () => {
  it("finds the album, then matches its tracklist", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        ok({
          results: {
            albums: {
              data: [album("9", "Other", "Someone"), album("1", "Album (Deluxe)", "Artist", 3)],
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        ok({
          data: [
            {
              ...album("1", "Album (Deluxe)", "Artist", 3),
              relationships: {
                tracks: {
                  data: [
                    song("s2", "Second", 1, 180_000, 2),
                    song("s1", "First", 1, 201_000),
                    { id: "v1", type: "music-videos", attributes: {} },
                  ],
                },
              },
            },
          ],
        }),
      );
    const service = new AppleMusicAlbumService(() => "token", fetchImpl);
    const out = await service.match(REQUEST);

    expect(fetchImpl.mock.calls[0][0]).toContain("/search?term=Artist%20Album&types=albums");
    expect(fetchImpl.mock.calls[1][0]).toContain("/albums/1?include=tracks");
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe("Bearer token");
    expect(out.album).toMatchObject({ id: "1", title: "Album (Deluxe)", artwork: "art" });
    expect(out.tracks.map((t) => t.id)).toEqual(["s1", "s2"]);
    expect(out.matches).toEqual([
      { track_id: "1-A1", result: expect.objectContaining({ id: "s1" }), confidence: "high" },
      { track_id: "1-A2", result: expect.objectContaining({ id: "s2" }), confidence: "high" },
      { track_id: "1-B1", result: null, confidence: "none" },
    ]);
  });

  it("answers no album when nothing fits", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(ok({ results: { albums: { data: [{ id: "x" }] } } }));
    const out = await new AppleMusicAlbumService(() => "t", fetchImpl).match(REQUEST);
    expect(out.album).toBeNull();
    expect(out.matches.every((m) => m.confidence === "none")).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("falls back to the search result when the album detail is empty", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(ok({ results: { albums: { data: [album("1", "Album", "Artist")] } } }))
      .mockResolvedValueOnce(ok({}));
    const out = await new AppleMusicAlbumService(() => "t", fetchImpl).match(REQUEST);
    expect(out.album?.id).toBe("1");
    expect(out.tracks).toEqual([]);
  });

  it("throws on an HTTP error", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 401 } as Response);
    await expect(new AppleMusicAlbumService(() => "t", fetchImpl).match(REQUEST)).rejects.toThrow(
      "Apple Music API 401",
    );
  });

  it("prefers the album whose track count agrees", () => {
    const service = new AppleMusicAlbumService(() => "t", vi.fn());
    const picked = service.pickAlbum(
      [album("a", "Album", "Artist", 10), album("b", "Album", "Artist", 3)],
      REQUEST,
    );
    expect(picked?.id).toBe("b");
  });
});

describe("AppleMusicAlbumService — sparse catalog data (#1390)", () => {
  it("uses the global fetch by default", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({}));
    vi.stubGlobal("fetch", fetchMock);
    const out = await new AppleMusicAlbumService(() => "t").match(REQUEST);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(out.album).toBeNull();
    vi.unstubAllGlobals();
  });

  it("orders songs missing disc or track numbers, and keeps untitled ones", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(ok({ results: { albums: { data: [album("1", "Album", "Artist")] } } }))
      .mockResolvedValueOnce(
        ok({
          data: [
            {
              id: "1",
              relationships: {
                tracks: {
                  data: [
                    song("s2", "Second", 2, 180_000),
                    { id: "s0", type: "songs", attributes: { url: "https://music/song/s0" } },
                    song("s1", "First", 1, 200_000),
                  ],
                },
              },
            },
          ],
        }),
      );
    const out = await new AppleMusicAlbumService(() => "t", fetchImpl).match(REQUEST);
    // The album's own attributes are missing, so the search result's are used.
    expect(out.album).toMatchObject({ id: "1", title: "Album" });
    expect(out.tracks.map((t) => t.id)).toEqual(["s0", "s1", "s2"]);
    expect(out.tracks[0]).toMatchObject({ title: undefined, duration: undefined });
    expect(out.matches[0].result?.id).toBe("s1");
  });
});
