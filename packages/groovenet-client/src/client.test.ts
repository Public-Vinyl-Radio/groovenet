import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const requestMock = vi.hoisted(() => vi.fn());
const createMock = vi.hoisted(() => vi.fn(() => ({ request: requestMock })));
const isAxiosErrorMock = vi.hoisted(() => vi.fn(() => false));

vi.mock("axios", () => ({
  default: {
    create: createMock,
    isAxiosError: isAxiosErrorMock,
  },
}));

import { GroovenetClient } from "./client.js";
import type { RecommendationCandidate, SpinCreateInput } from "./types.js";

const caDir = mkdtempSync(join(tmpdir(), "groovenet-client-ca-"));
const caFile = join(caDir, "ca.pem");
beforeAll(() =>
  writeFileSync(caFile, "-----BEGIN CERTIFICATE-----\nx\n-----END CERTIFICATE-----\n"),
);
afterAll(() => rmSync(caDir, { recursive: true, force: true }));

/** Build a client and make the next `request` resolve with `data`. */
function clientReturning(data: unknown) {
  requestMock.mockResolvedValue({ data });
  return new GroovenetClient({ baseUrl: "https://example.test" });
}

function candidate(overrides: Partial<RecommendationCandidate> = {}): RecommendationCandidate {
  return {
    trackId: "t1",
    friendId: 2,
    simIdentity: 0.75,
    simAudio: 0.25,
    metadata: {
      title: "Blue",
      artist: "Artist",
      album: "Album",
      bpm: 120,
      key: "8A",
      danceability: 0.6,
      moodHappy: 0.1,
      moodSad: 0.2,
      moodRelaxed: 0.3,
      moodAggressive: 0.4,
      tags: [],
      genreRefs: [],
      styles: [],
      genres: [],
    },
    ...overrides,
  };
}

beforeEach(() => {
  createMock.mockClear();
  requestMock.mockReset();
  requestMock.mockResolvedValue({ data: {} });
  isAxiosErrorMock.mockReset();
  isAxiosErrorMock.mockReturnValue(false);
});

describe("GroovenetClient constructor", () => {
  it("sets the base URL and JSON content type without an API key", () => {
    new GroovenetClient({ baseUrl: "https://example.test/api" });

    expect(createMock).toHaveBeenCalledWith({
      baseURL: "https://example.test/api",
      paramsSerializer: { indexes: null },
      headers: { "Content-Type": "application/json" },
    });
  });

  it("adds a bearer header when an API key is given", () => {
    new GroovenetClient({ baseUrl: "https://example.test", apiKey: "secret" });

    expect(createMock).toHaveBeenCalledWith({
      baseURL: "https://example.test",
      paramsSerializer: { indexes: null },
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer secret",
      },
    });
  });

  it("names the calling tool so the server can tag its analytics", () => {
    new GroovenetClient({ baseUrl: "https://example.test", clientName: "mcp" });

    expect(createMock).toHaveBeenCalledWith({
      baseURL: "https://example.test",
      paramsSerializer: { indexes: null },
      headers: {
        "Content-Type": "application/json",
        "X-Groovenet-Client": "mcp",
      },
    });
  });

  it("trusts the CA bundle at caCert while keeping verification on", () => {
    const dir = mkdtempSync(join(tmpdir(), "groovenet-ca-"));
    try {
      const path = join(dir, "ca.pem");
      writeFileSync(path, "-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----\n");
      new GroovenetClient({ baseUrl: "https://example.test", caCert: path });

      const config = createMock.mock.calls[0]![0] as {
        httpsAgent?: { options: { ca?: Buffer; rejectUnauthorized?: boolean } };
      };
      expect(config.httpsAgent?.options.ca?.toString()).toContain("BEGIN CERTIFICATE");
      expect(config.httpsAgent?.options.rejectUnauthorized).not.toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("attaches no https agent without caCert", () => {
    new GroovenetClient({ baseUrl: "https://example.test" });
    expect(createMock.mock.calls[0]![0]).not.toHaveProperty("httpsAgent");
  });

  it("names the path when the CA bundle cannot be read", () => {
    const path = join(tmpdir(), "groovenet-missing-ca.pem");
    expect(() => new GroovenetClient({ baseUrl: "https://example.test", caCert: path })).toThrow(
      `Cannot read CA certificate file "${path}": `,
    );
  });

  it("reports a non-Error read failure with the path", async () => {
    vi.resetModules();
    vi.doMock("fs", async (original) => ({
      ...(await original<typeof import("fs")>()),
      readFileSync: () => {
        throw "denied";
      },
    }));
    const { readCaCert } = await import("./client.js");
    expect(() => readCaCert("/x/ca.pem")).toThrow(
      'Cannot read CA certificate file "/x/ca.pem": denied',
    );
    vi.doUnmock("fs");
  });
});

describe("GroovenetClient error handling", () => {
  it("wraps an axios error with the response `error` field", async () => {
    isAxiosErrorMock.mockReturnValue(true);
    requestMock.mockRejectedValue({
      response: { data: { error: "no such track" } },
      message: "Request failed",
    });
    const client = new GroovenetClient({ baseUrl: "https://example.test" });

    await expect(client.listPlaylists()).rejects.toThrow("API Error: no such track");
  });

  it("appends validation `details` and `invalid` to the message", async () => {
    isAxiosErrorMock.mockReturnValue(true);
    const client = new GroovenetClient({ baseUrl: "https://example.test" });

    requestMock.mockRejectedValueOnce({
      response: {
        data: {
          error: "Invalid playlist payload",
          details: { fieldErrors: { playlist: ["Required"] } },
        },
      },
      message: "Request failed",
    });
    await expect(client.listPlaylists()).rejects.toThrow(
      'API Error: Invalid playlist payload {"fieldErrors":{"playlist":["Required"]}}',
    );

    requestMock.mockRejectedValueOnce({
      response: {
        data: {
          error: "Some tracks are missing",
          invalid: [{ track_id: "t1", reason: "missing_bpm" }],
        },
      },
      message: "Request failed",
    });
    await expect(client.listPlaylists()).rejects.toThrow(
      '[{"track_id":"t1","reason":"missing_bpm"}]',
    );
  });

  it("falls back to the response `message` field", async () => {
    isAxiosErrorMock.mockReturnValue(true);
    requestMock.mockRejectedValue({
      response: { data: { message: "bad request" } },
      message: "Request failed",
    });
    const client = new GroovenetClient({ baseUrl: "https://example.test" });

    await expect(client.listPlaylists()).rejects.toThrow("API Error: bad request");
  });

  it("falls back to the axios message when the response has no body", async () => {
    isAxiosErrorMock.mockReturnValue(true);
    requestMock.mockRejectedValue({ message: "Network Error" });
    const client = new GroovenetClient({ baseUrl: "https://example.test" });

    await expect(client.listPlaylists()).rejects.toThrow("API Error: Network Error");
  });

  it("rethrows non-axios errors untouched", async () => {
    const boom = new TypeError("boom");
    requestMock.mockRejectedValue(boom);
    const client = new GroovenetClient({ baseUrl: "https://example.test" });

    await expect(client.listPlaylists()).rejects.toBe(boom);
  });
});

describe("GroovenetClient.searchTracks", () => {
  it("uses the GET search API and maps hits to tracks", async () => {
    const hits = [{ track_id: "t1", title: "Blue", artist: "Artist", album: "Album" }];
    const client = clientReturning({
      hits,
      estimatedTotalHits: 1,
      offset: 0,
      limit: 20,
      processingTimeMs: 4,
    });

    await expect(client.searchTracks({ query: "blue", limit: 20 })).resolves.toEqual({
      tracks: hits,
      estimatedTotalHits: 1,
      offset: 0,
      limit: 20,
      processingTimeMs: 4,
    });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/tracks/search",
      data: undefined,
      params: { q: "blue", limit: 20, offset: 0, friend_id: undefined },
    });
  });

  it("defaults the query, limit and offset and forwards the friend filter", async () => {
    const client = clientReturning({
      hits: [],
      estimatedTotalHits: 0,
      offset: 0,
      limit: 10,
      processingTimeMs: 1,
    });

    await client.searchTracks({ filters: { friend_id: 7 } });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/tracks/search",
      data: undefined,
      params: { q: "", limit: 10, offset: 0, friend_id: 7 },
    });
  });

  it("sends a semantic mode and returns the ranking mode and degraded flag", async () => {
    const client = clientReturning({
      hits: [],
      estimatedTotalHits: 0,
      offset: 0,
      limit: 10,
      processingTimeMs: 1,
      mode: "hybrid",
      degraded: true,
    });

    await expect(
      client.searchTracks({ query: "dusty cumbia", mode: "hybrid" }),
    ).resolves.toMatchObject({
      mode: "hybrid",
      degraded: true,
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { q: "dusty cumbia", limit: 10, offset: 0, friend_id: undefined, mode: "hybrid" },
      }),
    );
  });

  it("forwards BPM, key and rating filters as query params (#412)", async () => {
    const client = clientReturning({
      hits: [],
      estimatedTotalHits: 0,
      offset: 0,
      limit: 10,
      processingTimeMs: 1,
    });

    await client.searchTracks({
      query: "house",
      filters: { friend_id: 6, bpm_min: 120, bpm_max: 126.5, key: "A minor", star_rating: 4 },
    });

    expect(requestMock.mock.calls[0][0].params).toEqual({
      q: "house",
      limit: 10,
      offset: 0,
      friend_id: 6,
      bpm_min: 120,
      bpm_max: 126.5,
      key: "A minor",
      star_rating: 4,
      mode: undefined,
    });
  });

  it("searchTracks forwards a year range (#1338)", async () => {
    const client = clientReturning({
      hits: [],
      estimatedTotalHits: 0,
      offset: 0,
      limit: 10,
      processingTimeMs: 1,
    });

    await client.searchTracks({ query: "", filters: { year_min: 1960, year_max: 1969 } });

    expect(requestMock.mock.calls[0][0].params).toMatchObject({ year_min: 1960, year_max: 1969 });
  });

  it("sends has_audio=1 only when asked for playable tracks", async () => {
    const client = clientReturning({
      hits: [],
      estimatedTotalHits: 0,
      offset: 0,
      limit: 10,
      processingTimeMs: 1,
    });

    await client.searchTracks({ filters: { has_audio: true } });
    await client.searchTracks({ filters: { has_audio: false } });

    expect(requestMock.mock.calls[0][0].params.has_audio).toBe(1);
    expect(requestMock.mock.calls[1][0].params.has_audio).toBeUndefined();
  });

  it("sends genres as a repeated param, and no param for none (#375)", async () => {
    const client = clientReturning({
      hits: [],
      estimatedTotalHits: 0,
      offset: 0,
      limit: 10,
      processingTimeMs: 1,
    });

    await client.searchTracks({ filters: { genre: ["latin", "jazz"] } });
    await client.searchTracks({ filters: { genre: [] } });

    expect(requestMock.mock.calls[0][0].params.genre).toEqual(["latin", "jazz"]);
    expect(requestMock.mock.calls[1][0].params.genre).toBeUndefined();
    expect(createMock.mock.calls[0][0]).toMatchObject({ paramsSerializer: { indexes: null } });
  });

  it("leaves lexical mode implicit", async () => {
    const client = clientReturning({
      hits: [],
      estimatedTotalHits: 0,
      offset: 0,
      limit: 10,
      processingTimeMs: 1,
    });

    const result = await client.searchTracks({ query: "blue", mode: "lexical" });

    expect(result).not.toHaveProperty("mode");
    expect(result).not.toHaveProperty("degraded");
    expect(requestMock.mock.calls[0][0].params.mode).toBeUndefined();
  });
});

describe("GroovenetClient track endpoints", () => {
  it("getTrack requests the track by id scoped to a friend", async () => {
    const track = { track_id: "t1" };
    const client = clientReturning(track);

    await expect(client.getTrack("t1", 3)).resolves.toBe(track);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/tracks/t1",
      data: undefined,
      params: { friend_id: 3 },
    });
  });

  it("getTrackLyrics returns the lyrics, or null on a 404", async () => {
    const lyrics = { text: "verse", source: "user", updated_at: "2026-11-11T00:00:00.000Z" };
    requestMock.mockResolvedValueOnce({ status: 200, data: lyrics });
    const client = new GroovenetClient({ baseUrl: "https://example.test" });

    await expect(client.getTrackLyrics("a/b", 3)).resolves.toEqual(lyrics);
    const config = requestMock.mock.calls[0][0];
    expect(config).toMatchObject({
      method: "GET",
      url: "/tracks/a%2Fb/lyrics",
      params: { friend_id: 3 },
    });
    expect(config.validateStatus(404)).toBe(true);
    expect(config.validateStatus(403)).toBe(false);

    requestMock.mockResolvedValueOnce({ status: 404, data: { error: "No lyrics for this track" } });
    await expect(client.getTrackLyrics("t1", 3)).resolves.toBeNull();
  });

  it("setTrackLyrics PUTs the text and deleteTrackLyrics DELETEs", async () => {
    const client = clientReturning({ deleted: true });

    await client.setTrackLyrics("t1", 3, "my verse");
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "PUT",
      url: "/tracks/t1/lyrics",
      data: { text: "my verse" },
      params: { friend_id: 3 },
    });

    await expect(client.deleteTrackLyrics("t1", 3)).resolves.toEqual({ deleted: true });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "DELETE",
      url: "/tracks/t1/lyrics",
      data: undefined,
      params: { friend_id: 3 },
    });
  });

  it("updateTrack merges the updates into the PATCH body", async () => {
    const client = clientReturning({ track_id: "t1" });

    await client.updateTrack("t1", { notes: "hello" }, 4);

    expect(requestMock).toHaveBeenCalledWith({
      method: "PATCH",
      url: "/tracks",
      data: { track_id: "t1", friend_id: 4, notes: "hello" },
      params: undefined,
    });
  });

  it("updateTrack defaults to friend 1", async () => {
    const client = clientReturning({ track_id: "t1" });

    await client.updateTrack("t1", { star_rating: 5 });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ data: { track_id: "t1", friend_id: 1, star_rating: 5 } }),
    );
  });

  it("getMissingAppleMusic filters on a null apple_music_url with default paging", async () => {
    const hits = [{ track_id: "t1" }];
    const client = clientReturning({ hits, estimatedTotalHits: 1 });

    await expect(client.getMissingAppleMusic()).resolves.toEqual({ tracks: hits, total: 1 });
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/tracks/search",
      data: undefined,
      params: { q: "", limit: 50, offset: 0, filter: "apple_music_url IS NULL" },
    });
  });

  it("getMissingAppleMusic converts a page number into an offset", async () => {
    const client = clientReturning({ hits: [], estimatedTotalHits: 0 });

    await client.getMissingAppleMusic(3, 25, "someone");

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ limit: 25, offset: 50 }) }),
    );
  });

  it("getMissingAppleMusic clamps a page below 1 to the first page", async () => {
    const client = clientReturning({ hits: [], estimatedTotalHits: 0 });

    await client.getMissingAppleMusic(0, 10);

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ offset: 0 }) }),
    );
  });

  it("batchGetTracks omits include_vectors by default", async () => {
    const client = clientReturning([]);
    const refs = [{ track_id: "t1", friend_id: 1 }];

    await client.batchGetTracks(refs);

    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/tracks/batch",
      data: { tracks: refs },
      params: undefined,
    });
  });

  it("batchGetTracks includes include_vectors when requested", async () => {
    const client = clientReturning([]);
    const refs = [{ track_id: "t1", friend_id: 1 }];

    await client.batchGetTracks(refs, { include_vectors: true });

    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/tracks/batch",
      data: { tracks: refs, include_vectors: true },
      params: undefined,
    });
  });

  it("batchGetTracks omits include_vectors when explicitly false", async () => {
    const client = clientReturning([]);

    await client.batchGetTracks([], { include_vectors: false });

    expect(requestMock).toHaveBeenCalledWith(expect.objectContaining({ data: { tracks: [] } }));
  });

  it("listDeletedTracks passes friend and paging params through", async () => {
    const client = clientReturning({ tracks: [], total: 0 });

    await client.listDeletedTracks(2, { limit: 5, offset: 10 });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/tracks/deleted",
      data: undefined,
      params: { friend_id: 2, limit: 5, offset: 10 },
    });
  });

  it("listDeletedTracks leaves optional params undefined when omitted", async () => {
    const client = clientReturning({ tracks: [], total: 0 });

    await client.listDeletedTracks();

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { friend_id: undefined, limit: undefined, offset: undefined },
      }),
    );
  });

  it("restoreTrack posts to the restore endpoint", async () => {
    const payload = { success: true, track_id: "t1", friend_id: 2, track: { track_id: "t1" } };
    const client = clientReturning(payload);

    await expect(client.restoreTrack("t1", 2)).resolves.toBe(payload);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/tracks/t1/restore",
      data: undefined,
      params: { friend_id: 2 },
    });
  });
});

describe("GroovenetClient album endpoints", () => {
  it("searchAlbums applies defaults for an empty query", async () => {
    const client = clientReturning({ albums: [], total: 0 });

    await client.searchAlbums();

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/albums",
      data: undefined,
      params: { q: "", limit: 20, offset: 0, sort: "created_at:desc" },
    });
  });

  it("searchAlbums forwards an explicit query including friend_id", async () => {
    const client = clientReturning({ albums: [], total: 0 });

    await client.searchAlbums({
      q: "kind of blue",
      limit: 5,
      offset: 10,
      sort: "title:asc",
      friend_id: 3,
    });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { q: "kind of blue", limit: 5, offset: 10, sort: "title:asc", friend_id: 3 },
      }),
    );
  });

  it("searchAlbums forwards genres (#375)", async () => {
    const client = clientReturning({ albums: [], total: 0 });

    await client.searchAlbums({ genre: ["cumbia"] });

    expect(requestMock.mock.calls[0][0].params.genre).toEqual(["cumbia"]);
  });

  it("searchAlbums forwards a year range (#1338)", async () => {
    const client = clientReturning({ albums: [], total: 0 });

    await client.searchAlbums({ year_min: 1955, year_max: 1962 });

    expect(requestMock.mock.calls[0][0].params).toMatchObject({ year_min: 1955, year_max: 1962 });
  });

  it("searchAlbums forwards ownership as one comma list, and omits an empty one (#1384)", async () => {
    const client = clientReturning({ albums: [], total: 0 });

    await client.searchAlbums({ ownership: ["owned", "wanted"] });
    await client.searchAlbums({ ownership: [] });

    expect(requestMock.mock.calls[0][0].params.ownership).toBe("owned,wanted");
    expect(requestMock.mock.calls[1][0].params).not.toHaveProperty("ownership");
  });

  it("searchAlbums omits friend_id when it is null", async () => {
    const client = clientReturning({ albums: [], total: 0 });

    await client.searchAlbums({ friend_id: null as unknown as undefined });

    const params = (requestMock.mock.calls[0][0] as { params: Record<string, unknown> }).params;
    expect(params).not.toHaveProperty("friend_id");
  });

  it("getAlbum requests one release", async () => {
    const album = { release_id: "r1" };
    const client = clientReturning(album);

    await expect(client.getAlbum("r1", 1)).resolves.toBe(album);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/albums/r1",
      data: undefined,
      params: { friend_id: 1 },
    });
  });

  it("getAlbumPlayableStructure hits the playable-structure route", async () => {
    const client = clientReturning({ release_id: "r1" });

    await client.getAlbumPlayableStructure("r1", 2);

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/albums/r1/playable-structure",
      data: undefined,
      params: { friend_id: 2 },
    });
  });

  it("updateAlbum merges updates into the PATCH body", async () => {
    const client = clientReturning({ success: true, album: {} });

    await client.updateAlbum("r1", 2, {
      album_notes: "reissue",
      genre_override_ids: [],
      style_override_ids: null,
    });

    expect(requestMock).toHaveBeenCalledWith({
      method: "PATCH",
      url: "/albums",
      data: {
        release_id: "r1",
        friend_id: 2,
        album_notes: "reissue",
        genre_override_ids: [],
        style_override_ids: null,
      },
      params: undefined,
    });
  });

  it("downloadAlbum posts to the download route", async () => {
    const result = { queued: 3 };
    const client = clientReturning(result);

    await expect(client.downloadAlbum("r1", 2)).resolves.toBe(result);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/albums/r1/download",
      data: undefined,
      params: { friend_id: 2 },
    });
  });

  it("deleteAlbum deletes by release id scoped to a friend", async () => {
    const result = { success: true };
    const client = clientReturning(result);

    await expect(client.deleteAlbum("r1", 2)).resolves.toBe(result);
    expect(requestMock).toHaveBeenCalledWith({
      method: "DELETE",
      url: "/albums/r1",
      data: undefined,
      params: { friend_id: 2 },
    });
  });
});

describe("GroovenetClient spin endpoints", () => {
  it("listSpins defaults limit and offset", async () => {
    const client = clientReturning({ spins: [], total: 0 });

    await client.listSpins({ friend_id: 1 });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/spins",
      data: undefined,
      params: {
        friend_id: 1,
        release_id: undefined,
        track_id: undefined,
        from: undefined,
        to: undefined,
        limit: 50,
        offset: 0,
        medium: undefined,
        cursor: undefined,
      },
    });
  });

  it("listSpins forwards every filter it is given", async () => {
    const client = clientReturning({ spins: [], total: 0 });

    await client.listSpins({
      friend_id: 1,
      release_id: "r1",
      track_id: "t1",
      from: "2026-01-01",
      to: "2026-02-01",
      limit: 5,
      offset: 0,
      medium: "digital",
      cursor: "abc",
    });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        params: {
          friend_id: 1,
          release_id: "r1",
          track_id: "t1",
          from: "2026-01-01",
          to: "2026-02-01",
          limit: 5,
          offset: 0,
          medium: "digital",
          cursor: "abc",
        },
      }),
    );
  });

  it("sendTestNotification posts the title and body, or an empty body", async () => {
    const client = clientReturning({ notification_id: "n1" });

    await client.sendTestNotification({ body: "hello" });
    await client.sendTestNotification();

    expect(requestMock).toHaveBeenNthCalledWith(1, {
      method: "POST",
      url: "/notifications/test",
      data: { body: "hello" },
      params: undefined,
    });
    expect(requestMock.mock.calls[1][0]).toMatchObject({ url: "/notifications/test", data: {} });
  });

  it("reads album of the day with an optional date and day count (#1627)", async () => {
    const client = clientReturning({ time_zone: "UTC", days: [] });
    await client.getAlbumsOfTheDay();
    await client.getAlbumsOfTheDay({ date: "2026-12-22", days: 3 });
    expect(requestMock.mock.calls[0][0]).toMatchObject({
      method: "GET",
      url: "/albums/of-the-day",
      params: { date: undefined, days: undefined },
    });
    expect(requestMock.mock.calls[1][0]).toMatchObject({
      params: { date: "2026-12-22", days: 3 },
    });
  });

  it("marks an album of the day pick opened (#1644)", async () => {
    const client = clientReturning({ opened_at: "2026-12-23T15:00:00.000Z" });
    const result = await client.openAlbumOfTheDayPick({ date: "2026-12-23", slot: 2 });
    expect(result.opened_at).toBe("2026-12-23T15:00:00.000Z");
    expect(requestMock.mock.calls[0][0]).toMatchObject({
      method: "POST",
      url: "/albums/of-the-day/open",
      data: { date: "2026-12-23", slot: 2 },
    });
  });

  it("reads album of the day stats with an optional window (#1628)", async () => {
    const client = clientReturning({ engines: [] });
    await client.getAlbumOfTheDayStats();
    await client.getAlbumOfTheDayStats({ days: 30 });
    expect(requestMock.mock.calls[0][0]).toMatchObject({
      method: "GET",
      url: "/albums/of-the-day/stats",
      params: { days: undefined, since: undefined },
    });
    expect(requestMock.mock.calls[1][0]).toMatchObject({ params: { days: 30 } });
  });

  it("listDownloadProviders reads the registry (#1676)", async () => {
    const client = clientReturning({ providers: [] });
    expect(await client.listDownloadProviders()).toEqual({ providers: [] });
    expect(requestMock.mock.calls[0][0]).toMatchObject({ method: "GET", url: "/providers" });
  });

  it("getNotificationStatus reads the delivery state", async () => {
    const client = clientReturning({ push: { enabled: false, environment: null } });
    await client.getNotificationStatus();
    expect(requestMock.mock.calls[0][0]).toMatchObject({
      method: "GET",
      url: "/notifications/status",
    });
  });

  it("reads and updates notification preferences", async () => {
    const client = clientReturning({ preferences: [], push: { available: false } });

    const read = await client.getNotificationPreferences();
    expect(read.push.available).toBe(false);
    await client.updateNotificationPreferences([{ category: "download_failed", enabled: false }]);

    expect(requestMock.mock.calls[0][0]).toMatchObject({
      method: "GET",
      url: "/notifications/preferences",
    });
    expect(requestMock.mock.calls[1][0]).toMatchObject({
      method: "PUT",
      url: "/notifications/preferences",
      data: { preferences: [{ category: "download_failed", enabled: false }] },
    });
  });

  it("createSpin posts the input as the body", async () => {
    const client = clientReturning({ id: 1 });
    const input: SpinCreateInput = {
      friend_id: 1,
      release_id: "r1",
      played_at: "2026-01-01T00:00:00Z",
      track_refs: [{ track_id: "t1", friend_id: 1 }],
    };

    await client.createSpin(input);

    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/spins",
      data: input,
      params: undefined,
    });
  });

  it("updateSpin patches a spin by id", async () => {
    const client = clientReturning({ session: { id: 42 } });

    await client.updateSpin(42, { friend_id: 1, track_refs: [{ track_id: "t1", friend_id: 1 }] });

    expect(requestMock).toHaveBeenCalledWith({
      method: "PATCH",
      url: "/spins/42",
      data: { friend_id: 1, track_refs: [{ track_id: "t1", friend_id: 1 }] },
      params: undefined,
    });
  });

  it("deleteSpin deletes by id scoped to a friend", async () => {
    const client = clientReturning({ success: true });

    await client.deleteSpin(42, 1);

    expect(requestMock).toHaveBeenCalledWith({
      method: "DELETE",
      url: "/spins/42",
      data: undefined,
      params: { friend_id: 1 },
    });
  });

  it("getHome requests the exact friend", async () => {
    const result = { counts: {} };
    const client = clientReturning(result);
    expect(await client.getHome({ friend_id: 7 })).toEqual(result);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/home",
      data: undefined,
      params: { friend_id: 7 },
    });
  });

  it("getSpinRecap requests the exact friend and month", async () => {
    const result = { stats: {} };
    const client = clientReturning(result);
    expect(await client.getSpinRecap({ friend_id: 7, month: "2026-10" })).toEqual(result);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/spins/recap",
      data: undefined,
      params: { friend_id: 7, month: "2026-10" },
    });
  });

  it("listTopSpinTracks defaults limit and offset", async () => {
    const client = clientReturning({ tracks: [] });

    await client.listTopSpinTracks({ friend_id: 1 });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/spins/top-tracks",
      data: undefined,
      params: { friend_id: 1, release_id: undefined, limit: 20, offset: 0 },
    });
  });

  it("listTopSpinTracks honours explicit paging", async () => {
    const client = clientReturning({ tracks: [] });

    await client.listTopSpinTracks({ friend_id: 1, release_id: "r1", limit: 3, offset: 6 });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ params: { friend_id: 1, release_id: "r1", limit: 3, offset: 6 } }),
    );
  });
});

describe("GroovenetClient playlist endpoints", () => {
  it("uses the set endpoint for set lifecycle operations", async () => {
    const client = clientReturning({ id: 4, playlist_id: 9 });
    await client.getLiveSet(9);
    await client.createLiveSet(9);
    await client.updateLiveSet(9, { title: "Late set" });
    await client.deleteLiveSet(9);
    expect(requestMock.mock.calls.map(([request]) => request)).toEqual([
      { method: "GET", url: "/playlists/9/set", data: undefined, params: undefined },
      { method: "POST", url: "/playlists/9/set", data: undefined, params: undefined },
      { method: "PUT", url: "/playlists/9/set", data: { title: "Late set" }, params: undefined },
      { method: "DELETE", url: "/playlists/9/set", data: undefined, params: undefined },
    ]);
  });
  it("listPlaylists returns the raw list", async () => {
    const playlists = [{ id: 1, name: "Set" }];
    const client = clientReturning(playlists);

    await expect(client.listPlaylists()).resolves.toBe(playlists);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/playlists",
      data: undefined,
      params: undefined,
    });
  });

  it("getPlaylistTracks normalises track refs and defaults a missing friend to 1", async () => {
    const client = clientReturning({
      playlist_id: 9,
      tracks: [
        { track_id: "t1", friend_id: 4, position: 0 },
        { track_id: "t2", friend_id: null, position: 1 },
        { track_id: "t3" },
      ],
    });

    await expect(client.getPlaylistTracks(9)).resolves.toEqual({
      track_refs: [
        { track_id: "t1", friend_id: 4, position: 0 },
        { track_id: "t2", friend_id: 1, position: 1 },
        { track_id: "t3", friend_id: 1, position: undefined },
      ],
    });
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/playlists/9/tracks",
      data: undefined,
      params: undefined,
    });
  });

  it("checkPlaylist returns the check in playlist order and lists unresolved refs", async () => {
    const track = (track_id: string, friend_id: number, bpm: number) => ({
      track_id,
      friend_id,
      bpm,
      key: "A minor",
      duration_seconds: 100,
    });
    requestMock
      .mockResolvedValueOnce({
        data: {
          playlist_id: 9,
          tracks: [
            { track_id: "1-A1", friend_id: 4, position: 0 },
            { track_id: "ghost", friend_id: 4, position: 1 },
            { track_id: "1-A2", friend_id: 4, position: 2 },
          ],
        },
      })
      // Returned out of playlist order on purpose.
      .mockResolvedValueOnce({ data: [track("1-A2", 4, 150), track("1-A1", 4, 120)] });
    const client = new GroovenetClient({ baseUrl: "https://example.test" });

    const result = await client.checkPlaylist(9, { bpmJumpThreshold: 10 });

    expect(result.unresolved_track_ids).toEqual(["ghost"]);
    expect(result.track_count).toBe(2);
    expect(result.total_duration_seconds).toBe(200);
    expect(result.bpm.jumps).toHaveLength(1);
    expect(result.bpm.curve.map((p) => p.track_id)).toEqual(["1-A1", "1-A2"]);
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/tracks/batch",
      data: {
        tracks: [
          { track_id: "1-A1", friend_id: 4, position: 0 },
          { track_id: "ghost", friend_id: 4, position: 1 },
          { track_id: "1-A2", friend_id: 4, position: 2 },
        ],
      },
      params: undefined,
    });
  });

  it("checkPlaylist skips the track lookup for an empty playlist", async () => {
    requestMock.mockClear();
    const client = clientReturning({ playlist_id: 9, tracks: [] });
    const result = await client.checkPlaylist("9");
    expect(result).toMatchObject({ track_count: 0, ok: true, unresolved_track_ids: [] });
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it("logs playlist spins with performance and derivation context", async () => {
    const result = {
      playlist_id: 9,
      performance_id: 4,
      performed_at: "2026-10-01T20:00:00Z",
      created: 2,
      skipped: 0,
    };
    const client = clientReturning(result);

    await expect(
      client.logPlaylistSpins(9, { performance_id: 4, derivation_id: "d1" }),
    ).resolves.toBe(result);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/playlists/9/spins",
      data: { performance_id: 4, derivation_id: "d1" },
      params: undefined,
    });
  });

  it("createPlaylist defaults to an empty track list", async () => {
    const client = clientReturning({ id: 1, name: "Set" });

    await client.createPlaylist("Set");

    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/playlists",
      data: { name: "Set", tracks: [] },
      params: undefined,
    });
  });

  it("createPlaylist forwards the given track ids", async () => {
    const client = clientReturning({ id: 1, name: "Set" });

    await client.createPlaylist("Set", ["t1", "t2"]);

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { name: "Set", tracks: [{ track_id: "t1" }, { track_id: "t2" }] },
      }),
    );
  });

  it("createPlaylist wraps bare ids with the default friend and keeps explicit friends", async () => {
    const client = clientReturning({ id: 1, name: "Set" });

    await client.createPlaylist(
      "Set",
      ["t1", { track_id: "t2", friend_id: 9 }, { track_id: "t3" }],
      6,
    );

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          name: "Set",
          tracks: [
            { track_id: "t1", friend_id: 6 },
            { track_id: "t2", friend_id: 9 },
            { track_id: "t3", friend_id: 6 },
          ],
        },
      }),
    );
  });

  it("createPlaylist surfaces API validation errors", async () => {
    requestMock.mockRejectedValueOnce(new Error("Invalid playlist payload"));
    const client = clientReturning({});

    await expect(client.createPlaylist("Set", ["t1"], 6)).rejects.toThrow(
      /Invalid playlist payload/,
    );
  });

  it("generatePlaylist returns an array result as-is", async () => {
    const ordered = [{ track_id: "t2" }, { track_id: "t1" }];
    const client = clientReturning({ result: ordered });

    await expect(client.generatePlaylist([])).resolves.toBe(ordered);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/playlists/genetic",
      data: { playlist: [] },
      params: undefined,
    });
  });

  it("generatePlaylist sends the optimizer mode when given", async () => {
    const client = clientReturning({ result: [] });

    await client.generatePlaylist([], "greedy");
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/playlists/genetic",
      data: { playlist: [], mode: "greedy" },
      params: undefined,
    });
  });

  it("optimizePlaylist sends the ranking profile and library, and reports what ordered it (#1193)", async () => {
    const ranking = { id: "beatmatcher", name: "Beatmatcher", fallback: false };
    const client = clientReturning({ result: [{ track_id: "t1" }], mode: "greedy", ranking });

    await expect(
      client.optimizePlaylist([], { mode: "greedy", profile: "beatmatcher", friendId: 2 }),
    ).resolves.toEqual({ tracks: [{ track_id: "t1" }], mode: "greedy", ranking });
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/playlists/genetic",
      data: { playlist: [], mode: "greedy", friend_id: 2, ranking: "beatmatcher" },
      params: undefined,
    });
  });

  it("optimizePlaylist sends only the tracks by default, and tolerates an older server", async () => {
    const client = clientReturning({ result: { "0": { track_id: "t1" } } });

    await expect(client.optimizePlaylist([])).resolves.toEqual({
      tracks: [{ track_id: "t1" }],
      mode: null,
      ranking: null,
    });
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/playlists/genetic",
      data: { playlist: [] },
      params: undefined,
    });
  });

  it("generatePlaylist flattens a keyed-object result into an array", async () => {
    const client = clientReturning({
      result: { "0": { track_id: "t2" }, "1": { track_id: "t1" } },
    });

    await expect(client.generatePlaylist([])).resolves.toEqual([
      { track_id: "t2" },
      { track_id: "t1" },
    ]);
  });
});

describe("GroovenetClient genres", () => {
  it("gets similar genres with an encoded slug and the requested limit, preserving the raw response", async () => {
    const response = {
      genre: { id: "g-1", name: "Cumbia", slug: "cumbia", track_count: 20 },
      related: [
        {
          id: "g-2",
          name: "Salsa",
          slug: "salsa",
          track_count: 10,
          score: 1.42,
          signals: { taxonomy: "sibling", npmi: 0.42, shared_albums: 7 },
        },
      ],
    };
    const client = clientReturning(response);

    await expect(client.getSimilarGenres("cumbia/son?", { limit: 3 })).resolves.toBe(response);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/genres/cumbia%2Fson%3F/similar",
      data: undefined,
      params: { limit: 3 },
    });
  });

  it("leaves the similar-genre limit to the API when omitted, including empty results", async () => {
    const response = {
      genre: { id: "g-1", name: "Cumbia", slug: "cumbia", track_count: 0 },
      related: [],
    };
    const client = clientReturning(response);
    await expect(client.getSimilarGenres("cumbia")).resolves.toBe(response);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/genres/cumbia/similar",
      data: undefined,
      params: {},
    });
  });

  it("propagates errors loading similar genres", async () => {
    const client = clientReturning(null);
    requestMock.mockRejectedValue(new Error("Unknown genre: polka"));
    await expect(client.getSimilarGenres("polka")).rejects.toThrow("Unknown genre: polka");
  });

  it("gets the canonical taxonomy tree", async () => {
    const genres = [{ id: "genre-1", name: "Latin", children: [] }];
    const client = clientReturning({ genres });

    await expect(client.getGenres()).resolves.toEqual({ genres });
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/genres",
      data: undefined,
      params: undefined,
    });
  });
});

describe("GroovenetClient friends", () => {
  it("getFriends prefers a `results` payload", async () => {
    const results = [{ id: 7, username: "dj" }];
    const client = clientReturning({ results });

    await expect(client.getFriends()).resolves.toBe(results);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/friends",
      data: undefined,
      params: undefined,
    });
  });

  it("getFriends synthesises ids from a username list", async () => {
    const client = clientReturning({ friends: ["ann", "bob"] });

    await expect(client.getFriends()).resolves.toEqual([
      { id: 1, username: "ann" },
      { id: 2, username: "bob" },
    ]);
  });

  it("getFriends returns an empty list for an empty payload", async () => {
    const client = clientReturning({});

    await expect(client.getFriends()).resolves.toEqual([]);
  });

  it("addFriend posts the username", async () => {
    const client = clientReturning({});

    await expect(client.addFriend("ann")).resolves.toBeUndefined();
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/friends",
      data: { username: "ann" },
      params: undefined,
    });
  });
});

describe("GroovenetClient appearance settings", () => {
  it("getAppearanceSettings reads the shared palette", async () => {
    const client = clientReturning({ palette: "sleeve" });

    await expect(client.getAppearanceSettings()).resolves.toEqual({ palette: "sleeve" });
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/settings/appearance",
      data: undefined,
      params: undefined,
    });
  });

  it("setAppearancePalette puts the palette id", async () => {
    const client = clientReturning({ palette: "riso" });

    await expect(client.setAppearancePalette("riso")).resolves.toEqual({ palette: "riso" });
    expect(requestMock).toHaveBeenCalledWith({
      method: "PUT",
      url: "/settings/appearance",
      data: { palette: "riso" },
      params: undefined,
    });
  });
});

describe("GroovenetClient appearance fonts", () => {
  it("updateAppearanceSettings sends only what changed", async () => {
    const fonts = { display: "default", body: "inter", label: "default", data: "default" };
    const client = clientReturning({ palette: "sleeve", fonts });

    await expect(client.updateAppearanceSettings({ fonts: { body: "inter" } })).resolves.toEqual({
      palette: "sleeve",
      fonts,
    });
    expect(requestMock).toHaveBeenCalledWith({
      method: "PUT",
      url: "/settings/appearance",
      data: { fonts: { body: "inter" } },
      params: undefined,
    });
  });
});

describe("GroovenetClient external search helpers", () => {
  it("searchAppleMusic posts the lookup options", async () => {
    const client = clientReturning({ results: [] });
    const opts = { title: "Blue", artist: "Artist", album: "Album", isrc: "US1234567890" };

    await client.searchAppleMusic(opts);

    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/providers/apple-music/search",
      data: opts,
      params: undefined,
    });
  });

  it("searchYoutube posts the lookup options", async () => {
    const client = clientReturning({ results: [] });

    await client.searchYoutube({ title: "Blue", artist: "Artist" });

    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/providers/youtube/music-search",
      data: { title: "Blue", artist: "Artist" },
      params: undefined,
    });
  });
});

describe("GroovenetClient.findSimilarIdentity", () => {
  it("queries identity candidates and maps them to distances", async () => {
    const client = clientReturning({ candidates: [candidate()] });

    await expect(client.findSimilarIdentity("seed", 1)).resolves.toEqual({
      source_track_id: "seed",
      source_friend_id: 1,
      filters: {},
      count: 1,
      tracks: [
        {
          track_id: "t1",
          friend_id: 2,
          title: "Blue",
          artist: "Artist",
          album: "Album",
          distance: 0.25,
          bpm: 120,
          key: "8A",
          danceability: 0.6,
          mood_happy: 0.1,
          mood_sad: 0.2,
          mood_relaxed: 0.3,
          mood_aggressive: 0.4,
        },
      ],
    });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/recommendations/candidates",
      data: undefined,
      params: {
        track_id: "seed",
        friend_id: 1,
        mode: "identity",
        limit_identity: 10,
        limit_audio: 0,
      },
    });
  });

  it("treats a null simIdentity as maximum distance", async () => {
    const client = clientReturning({ candidates: [candidate({ simIdentity: null })] });

    const result = await client.findSimilarIdentity("seed", 1);
    expect(result.tracks[0].distance).toBe(1);
  });

  it("forwards limit and ivfflat_probes", async () => {
    const client = clientReturning({ candidates: [] });

    await client.findSimilarIdentity("seed", 1, { limit: 3, ivfflat_probes: 20 });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ limit_identity: 3, ivfflat_probes: 20 }),
      }),
    );
  });

  it.each([
    ["era", { era: "1970s" }],
    ["country", { country: "US" }],
    ["tags", { tags: "jazz" }],
  ])("rejects an unsupported %s filter", async (_name, opts) => {
    const client = new GroovenetClient({ baseUrl: "https://example.test" });

    await expect(client.findSimilarIdentity("seed", 1, opts)).rejects.toThrow(
      "Identity search filters are not supported by the current Groovenet API.",
    );
    expect(requestMock).not.toHaveBeenCalled();
  });
});

describe("GroovenetClient.getRecommendationCandidates", () => {
  it("sends only the seed when no options are given", async () => {
    const client = clientReturning({ candidates: [] });

    await client.getRecommendationCandidates("seed", 1);

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/recommendations/candidates",
      data: undefined,
      params: { track_id: "seed", friend_id: 1 },
    });
  });

  it("forwards every optional limit", async () => {
    const client = clientReturning({ candidates: [] });

    await client.getRecommendationCandidates("seed", 1, {
      limit_identity: 5,
      limit_audio: 6,
      ivfflat_probes: 7,
    });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        params: {
          track_id: "seed",
          friend_id: 1,
          limit_identity: 5,
          limit_audio: 6,
          ivfflat_probes: 7,
        },
      }),
    );
  });

  it("asks for the ranking breakdown with a named config", async () => {
    const client = clientReturning({ candidates: [] });

    await client.getRecommendationCandidates("seed", 1, { breakdown: true, ranker: "strict" });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { track_id: "seed", friend_id: 1, breakdown: "true", ranker: "strict" },
      }),
    );
  });

  it("omits the breakdown when it is off", async () => {
    const client = clientReturning({ candidates: [] });

    await client.getRecommendationCandidates("seed", 1, { breakdown: false });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ params: { track_id: "seed", friend_id: 1 } }),
    );
  });
});

describe("GroovenetClient.findSimilarVibe", () => {
  it("queries audio candidates and maps them to distances", async () => {
    const client = clientReturning({ candidates: [candidate()] });

    await expect(client.findSimilarVibe("seed", 1)).resolves.toEqual({
      source_track_id: "seed",
      source_friend_id: 1,
      count: 1,
      tracks: [
        {
          track_id: "t1",
          friend_id: 2,
          title: "Blue",
          artist: "Artist",
          album: "Album",
          distance: 0.75,
          bpm: 120,
          key: "8A",
          danceability: 0.6,
          mood_happy: 0.1,
          mood_sad: 0.2,
          mood_relaxed: 0.3,
          mood_aggressive: 0.4,
        },
      ],
    });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/recommendations/candidates",
      data: undefined,
      params: {
        track_id: "seed",
        friend_id: 1,
        mode: "audio",
        limit_identity: 0,
        limit_audio: 10,
      },
    });
  });

  it("treats a null simAudio as maximum distance", async () => {
    const client = clientReturning({ candidates: [candidate({ simAudio: null })] });

    const result = await client.findSimilarVibe("seed", 1);
    expect(result.tracks[0].distance).toBe(1);
  });

  it("forwards limit and ivfflat_probes", async () => {
    const client = clientReturning({ candidates: [] });

    await client.findSimilarVibe("seed", 1, { limit: 4, ivfflat_probes: 30 });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ limit_audio: 4, ivfflat_probes: 30 }),
      }),
    );
  });
});

describe("GroovenetClient fingerprint endpoints", () => {
  it("starts an indexing run", async () => {
    const client = clientReturning({ run_id: "run-1", queued: 12 });

    const run = await client.startFingerprintIndex({ scope: "missing" });

    expect(run.run_id).toBe("run-1");
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/fingerprints/index",
      data: { scope: "missing" },
      params: undefined,
    });
  });

  it("forwards a narrowed scope", async () => {
    const client = clientReturning({});

    await client.startFingerprintIndex({
      scope: "release",
      release_id: "r9",
      friend_id: 2,
      force: true,
    });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { scope: "release", release_id: "r9", friend_id: 2, force: true },
      }),
    );
  });

  it("reads a run's progress", async () => {
    const client = clientReturning({ run_id: "run-1", indexed: 7 });

    const run = await client.getFingerprintIndexRun("run-1");

    expect(run.indexed).toBe(7);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/fingerprints/index/run-1",
      data: undefined,
      params: undefined,
    });
  });

  it("escapes a run id", async () => {
    const client = clientReturning({});

    await client.getFingerprintIndexRun("run/../secrets");

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: "/fingerprints/index/run%2F..%2Fsecrets" }),
    );
  });
});

describe("GroovenetClient audio metadata backfill endpoints (#1049)", () => {
  it("starts a backfill with an empty request by default", async () => {
    const client = clientReturning({ run_id: "run-1", total: 3 });

    const run = await client.startAudioMetadataBackfill();

    expect(run.total).toBe(3);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/tracks/audio-metadata/backfill",
      data: {},
      params: undefined,
    });
  });

  it("forwards force and friend_id", async () => {
    const client = clientReturning({});

    await client.startAudioMetadataBackfill({ force: true, friend_id: 2 });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ data: { force: true, friend_id: 2 } }),
    );
  });

  it("links AAC files beside lossless FLACs", async () => {
    const client = clientReturning({ scanned: 2, linked: 1, already_linked: 1, failed: 0 });

    const result = await client.backfillTrackAudioFiles();

    expect(result.linked).toBe(1);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ method: "POST", url: "/tracks/audio-files/backfill" }),
    );
  });

  it("reads a run and escapes its id", async () => {
    const client = clientReturning({ run_id: "r", probed: 4 });

    const run = await client.getAudioMetadataBackfillRun("r/../x");

    expect(run.probed).toBe(4);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/tracks/audio-metadata/backfill/r%2F..%2Fx",
      data: undefined,
      params: undefined,
    });
  });
});

describe("GroovenetClient embedded tags endpoints (#673)", () => {
  it("starts a backfill with an empty request by default", async () => {
    const client = clientReturning({ run_id: "run-1", total: 3 });
    const run = await client.startEmbeddedTagsBackfill();
    expect(run.total).toBe(3);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/tracks/embedded-tags/backfill",
      data: {},
      params: undefined,
    });
  });

  it("forwards force and friend_id", async () => {
    const client = clientReturning({});
    await client.startEmbeddedTagsBackfill({ force: true, friend_id: 2 });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ data: { force: true, friend_id: 2 } }),
    );
  });

  it("reads a run and escapes its id", async () => {
    const client = clientReturning({ run_id: "r", read: 4 });
    const run = await client.getEmbeddedTagsBackfillRun("r/../x");
    expect(run.read).toBe(4);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/tracks/embedded-tags/backfill/r%2F..%2Fx",
      data: undefined,
      params: undefined,
    });
  });
});

describe("GroovenetClient album about endpoints (#1331)", () => {
  it("reads an album's facts for a library, escaping the release id", async () => {
    const client = clientReturning({ release_id: "1", parsed: true });
    const about = await client.getAlbumAbout("1/x", 6);
    expect(about.parsed).toBe(true);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/albums/1%2Fx/about",
      data: undefined,
      params: { friend_id: 6 },
    });
  });

  it("starts a backfill with an empty request by default and forwards options", async () => {
    const client = clientReturning({ run_id: "run-1", total: 3 });
    expect((await client.startAlbumAboutBackfill()).total).toBe(3);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/albums/about/backfill",
      data: {},
      params: undefined,
    });
    await client.startAlbumAboutBackfill({ friend_id: 2, force: true, masters: false });
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { friend_id: 2, force: true, masters: false } }),
    );
  });

  it("reads a run and escapes its id", async () => {
    const client = clientReturning({ run_id: "r", parsed: 4 });
    expect((await client.getAlbumAboutBackfillRun("r/../x")).parsed).toBe(4);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/albums/about/backfill/r%2F..%2Fx",
      data: undefined,
      params: undefined,
    });
  });
});

describe("GroovenetClient album market endpoints (#1396)", () => {
  it("reads the stored prices for a library, escaping the release id", async () => {
    const client = clientReturning({ release_id: "1/x", enabled: true });
    expect((await client.getAlbumMarket("1/x", 6)).enabled).toBe(true);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/albums/1%2Fx/market",
      data: undefined,
      params: { friend_id: 6 },
    });
  });

  it("asks for a refresh", async () => {
    const client = clientReturning({ status: "queued" });
    expect((await client.refreshAlbumMarket("1/x", 6)).status).toBe("queued");
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/albums/1%2Fx/market",
      data: undefined,
      params: { friend_id: 6 },
    });
  });
});

describe("GroovenetClient Bandcamp lookup (#1397)", () => {
  it("asks for a lookup now", async () => {
    const client = clientReturning({ status: "queued" });
    expect((await client.refreshAlbumBandcamp("1/x", 6)).status).toBe("queued");
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/albums/1%2Fx/bandcamp",
      data: undefined,
      params: { friend_id: 6 },
    });
  });

  it("sends the owner's decision", async () => {
    const client = clientReturning({ state: "none" });
    expect((await client.decideAlbumBandcamp("1/x", 6, "reject")).state).toBe("none");
    expect(requestMock).toHaveBeenCalledWith({
      method: "PATCH",
      url: "/albums/1%2Fx/bandcamp",
      data: { decision: "reject" },
      params: { friend_id: 6 },
    });
  });
});

describe("GroovenetClient album promotions (#1387)", () => {
  it("lists promotions, pending unless asked", async () => {
    const client = clientReturning({ promotions: [{ id: 1 }] });
    expect(await client.listAlbumPromotions()).toEqual([{ id: 1 }]);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/albums/promotions",
      data: undefined,
      params: {},
    });
    await client.listAlbumPromotions({ friend_id: 2, release_id: "9", status: "kept" });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/albums/promotions",
      data: undefined,
      params: { friend_id: 2, release_id: "9", status: "kept" },
    });
  });

  it("reads one promotion", async () => {
    const client = clientReturning({ mapping: null });
    expect((await client.getAlbumPromotion(3)).mapping).toBeNull();
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/albums/promotions/3",
      data: undefined,
      params: undefined,
    });
  });

  it("promotes with fixes, or an empty body by default", async () => {
    const client = clientReturning({ already_promoted: false });
    await client.promoteAlbumPromotion(3);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/albums/promotions/3/promote",
      data: {},
      params: undefined,
    });
    const body = { pairs: [{ from: "a", to: null }], dry_run: true };
    expect((await client.promoteAlbumPromotion(3, body)).already_promoted).toBe(false);
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/albums/promotions/3/promote",
      data: body,
      params: undefined,
    });
  });

  it("keeps both", async () => {
    const client = clientReturning({ promotion: { status: "kept" } });
    expect((await client.keepAlbumPromotion(3)).promotion.status).toBe("kept");
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/albums/promotions/3/keep",
      data: undefined,
      params: undefined,
    });
  });
});

describe("GroovenetClient ISRC endpoints (#1156)", () => {
  it("starts a backfill with an empty request by default", async () => {
    const client = clientReturning({ run_id: "run-1", total: 3 });
    expect((await client.startIsrcBackfill()).total).toBe(3);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/tracks/isrc/backfill",
      data: {},
      params: undefined,
    });
  });

  it("forwards limit and dry_run", async () => {
    const client = clientReturning({});
    await client.startIsrcBackfill({ limit: 5, dry_run: true });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ data: { limit: 5, dry_run: true } }),
    );
  });

  it("reads a run and escapes its id", async () => {
    const client = clientReturning({ run_id: "r", filled: 4 });
    expect((await client.getIsrcBackfillRun("r/../x")).filled).toBe(4);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/tracks/isrc/backfill/r%2F..%2Fx",
      data: undefined,
      params: undefined,
    });
  });
});

describe("GroovenetClient embeddings endpoints (#388)", () => {
  it("starts a backfill run with defaults when called with no request", async () => {
    const client = clientReturning({ run_id: "run-1", queued: 5 });

    const run = await client.startEmbeddingBackfill();

    expect((run as { run_id: string }).run_id).toBe("run-1");
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/embeddings/backfill",
      data: {},
      params: undefined,
    });
  });

  it("forwards a narrowed backfill request", async () => {
    const client = clientReturning({});

    await client.startEmbeddingBackfill({
      scope: "release",
      release_id: "r9",
      types: ["identity"],
      dry_run: true,
    });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { scope: "release", release_id: "r9", types: ["identity"], dry_run: true },
      }),
    );
  });

  it("reads a backfill run's progress", async () => {
    const client = clientReturning({ run_id: "run-1", success: 3 });

    const run = await client.getEmbeddingBackfillRun("run-1");

    expect(run.success).toBe(3);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/embeddings/backfill/run-1",
      data: undefined,
      params: undefined,
    });
  });

  it("escapes a run id", async () => {
    const client = clientReturning({});

    await client.getEmbeddingBackfillRun("run/../secrets");

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: "/embeddings/backfill/run%2F..%2Fsecrets" }),
    );
  });

  it("reads embedding status, optionally for one friend", async () => {
    const client = clientReturning({ total_tracks: 100, missing: { identity: 1 } });

    const status = await client.getEmbeddingStatus(7);

    expect(status.total_tracks).toBe(100);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/embeddings/status",
      data: undefined,
      params: { friend_id: 7 },
    });
  });
});

describe("GroovenetClient system storage", () => {
  it("reads storage totals", async () => {
    const client = clientReturning({ totals: { files: 3 } });

    const storage = await client.getSystemStorage();

    expect(storage.totals.files).toBe(3);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/system/storage",
      data: undefined,
      params: undefined,
    });
  });
});

describe("GroovenetClient API usage", () => {
  it("reads usage with the query", async () => {
    const client = clientReturning({ rows: [], totals: { count: 0 } });

    await client.getApiUsage({ groupBy: "op", granularity: "day" });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/telemetry/usage",
      data: undefined,
      params: { groupBy: "op", granularity: "day" },
    });
  });

  it("reads usage with no query", async () => {
    const client = clientReturning({ rows: [] });

    await client.getApiUsage();

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ method: "GET", url: "/telemetry/usage" }),
    );
  });

  it("posts a batch of buckets", async () => {
    const client = clientReturning({ accepted: 1 });
    const body = {
      buckets: [
        {
          hour: "2026-12-15T10:00:00Z",
          provider: "gamdl",
          op: "download",
          source: "pipeline",
          outcome: "ok" as const,
          count: 2,
        },
      ],
    };

    const res = await client.ingestApiUsage(body);

    expect(res.accepted).toBe(1);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/telemetry/usage",
      data: body,
      params: undefined,
    });
  });
});

describe("GroovenetClient vinyl debug endpoints", () => {
  it("lists detections with defaults", async () => {
    const client = clientReturning({ detections: [], count: 0 });

    await client.listDetections();

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        url: "/detections/recent",
        params: expect.objectContaining({ limit: 30 }),
      }),
    );
  });

  it("forwards the matched filter only when set", async () => {
    const client = clientReturning({ detections: [], count: 0 });

    await client.listDetections({ matched: false, source_id: "aswitch" });

    expect(requestMock.mock.calls[0][0].params).toMatchObject({
      matched: false,
      source_id: "aswitch",
    });
  });

  it("omits the matched filter when unset, so both kinds come back", async () => {
    const client = clientReturning({ detections: [], count: 0 });

    await client.listDetections({ source_id: "aswitch" });

    expect(requestMock.mock.calls[0][0].params).not.toHaveProperty("matched");
  });

  it("lists ingests", async () => {
    const client = clientReturning({ ingests: [], count: 0 });

    await client.listIngests({ status: "failed" });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/audio/ingest/recent",
        params: expect.objectContaining({ status: "failed" }),
      }),
    );
  });

  it("reads the pipeline stats", async () => {
    const client = clientReturning({ index: { indexed_tracks: 3783 } });

    const stats = await client.getIngestStats({ minutes: 15 });

    expect(stats.index.indexed_tracks).toBe(3783);
    expect(requestMock.mock.calls[0][0].url).toBe("/audio/ingest/stats");
  });

  it("posts a manual aggregation backfill", async () => {
    const client = clientReturning({
      since: "2026-08-01T00:00:00Z",
      created: 2,
      skipped: 1,
      sources: [{ source_id: "living-room-vinyl", created: 2, skipped: 1 }],
    });

    const result = await client.aggregateSpins({ since: "2026-08-01T00:00:00Z" });

    expect(result.created).toBe(2);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/spins/aggregate",
      data: { since: "2026-08-01T00:00:00Z" },
      params: undefined,
    });
  });

  it("scopes the backfill to one source", async () => {
    const client = clientReturning({ since: "x", created: 0, skipped: 0, sources: [] });

    await client.aggregateSpins({
      since: "2026-08-01T00:00:00Z",
      source_id: "living-room-vinyl",
    });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { since: "2026-08-01T00:00:00Z", source_id: "living-room-vinyl" },
      }),
    );
  });
});

describe("set derivation (#282)", () => {
  const sha = "c".repeat(64);

  it("asks whether a recording is held, treating 404 as an answer", async () => {
    const client = new GroovenetClient({ baseUrl: "https://example.test" });
    requestMock.mockResolvedValueOnce({ status: 200, data: "" });
    expect(await client.hasSetRecording(sha)).toBe(true);

    requestMock.mockResolvedValueOnce({ status: 404, data: "" });
    expect(await client.hasSetRecording(sha)).toBe(false);

    const config = requestMock.mock.calls[0][0];
    expect(config).toMatchObject({ method: "HEAD", url: `/set-recordings/${sha}` });
    expect(config.validateStatus(404)).toBe(true);
    expect(config.validateStatus(500)).toBe(false);
  });

  it("streams an upload with its size, an encoded filename and progress", async () => {
    const client = new GroovenetClient({ baseUrl: "https://example.test" });
    requestMock.mockResolvedValueOnce({ status: 201, data: { sha256: sha } });
    const body = new Uint8Array([1, 2, 3]);
    const progress: number[] = [];

    const stored = await client.uploadSetRecording(sha, body, {
      size: 3,
      filename: "Carlos Díaz.mp3",
      onProgress: (sent) => progress.push(sent),
    });

    expect(stored).toEqual({ sha256: sha });
    const config = requestMock.mock.calls[0][0];
    expect(config).toMatchObject({
      method: "PUT",
      url: `/set-recordings/${sha}`,
      data: body,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": "3",
        "X-Filename": "Carlos%20D%C3%ADaz.mp3",
      },
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      // Redirects would route the body through follow-redirects, which keeps
      // a copy of all of it: the whole recording in memory.
      maxRedirects: 0,
    });
    config.onUploadProgress({ loaded: 2 });
    expect(progress).toEqual([2]);
  });

  it("uploads without a filename or a progress callback", async () => {
    const client = new GroovenetClient({ baseUrl: "https://example.test" });
    requestMock.mockResolvedValueOnce({ status: 200, data: {} });

    await client.uploadSetRecording(sha, new Uint8Array(), { size: 0 });

    const config = requestMock.mock.calls[0][0];
    expect(config.headers).not.toHaveProperty("X-Filename");
    expect(() => config.onUploadProgress({ loaded: 1 })).not.toThrow();
  });

  it("surfaces an upload the server refused", async () => {
    isAxiosErrorMock.mockReturnValue(true);
    requestMock.mockRejectedValue({
      response: { data: { error: "hash_mismatch" } },
      message: "422",
    });
    const client = new GroovenetClient({ baseUrl: "https://example.test" });

    await expect(client.uploadSetRecording(sha, new Uint8Array(), { size: 0 })).rejects.toThrow(
      "API Error: hash_mismatch",
    );
  });

  it("starts a derivation", async () => {
    const client = clientReturning({ id: "d1", reused: false });

    await client.createSetDerivation({ recording_sha256: sha, live_set_id: 4, force: true });

    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/set-derivations",
      data: { recording_sha256: sha, live_set_id: 4, force: true },
      params: undefined,
    });
  });

  it("reads a derivation against a playlist", async () => {
    const client = clientReturning({ tracklist: [] });

    await client.getSetDerivation("d1", { playlist_id: 176 });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/set-derivations/d1",
      data: undefined,
      params: { playlist_id: 176, live_set_id: undefined },
    });
  });

  it("reads a derivation with no plan", async () => {
    const client = clientReturning({ tracklist: [] });
    await client.getSetDerivation("d1");
    expect(requestMock.mock.calls[0][0].params).toEqual({
      playlist_id: undefined,
      live_set_id: undefined,
    });
  });
});

describe("playlist visibility (#1284)", () => {
  it("creates a private playlist", async () => {
    const client = clientReturning({ id: 1, name: "Mine" });
    await client.createPlaylist("Mine", [], undefined, { visibility: "private" });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ data: { name: "Mine", tracks: [], visibility: "private" } }),
    );
  });

  it("changes a playlist's visibility", async () => {
    const client = clientReturning({ id: 176, visibility: "household" });
    await client.setPlaylistVisibility(176, "household");
    expect(requestMock).toHaveBeenCalledWith({
      method: "PATCH",
      url: "/playlists",
      data: { id: 176, visibility: "household" },
      params: undefined,
    });
  });
});

describe("setPlaylistTracks", () => {
  it("replaces a playlist's tracks with the ordered list", async () => {
    const client = clientReturning({ id: 176 });
    await client.setPlaylistTracks(176, [{ track_id: "1-A1", friend_id: 1 }]);
    expect(requestMock).toHaveBeenCalledWith({
      method: "PATCH",
      url: "/playlists",
      data: { id: 176, tracks: [{ track_id: "1-A1", friend_id: 1 }] },
      params: undefined,
    });
  });
});

describe("GroovenetClient record care endpoints", () => {
  beforeEach(() => requestMock.mockReset());

  const copy = { id: 3, friend_id: 1, release_id: "r1", is_default: true };
  const action = { id: 11, copy_id: 3, action_type: "cleaned" };

  it("listRecordCopies unwraps items", async () => {
    const client = clientReturning({ items: [copy] });

    await expect(client.listRecordCopies(1, "r1")).resolves.toEqual([copy]);
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/record-copies",
      data: undefined,
      params: { friend_id: 1, release_id: "r1" },
    });
  });

  it("createRecordCopy, updateRecordCopy and deleteRecordCopy unwrap the copy", async () => {
    const client = clientReturning({ copy, success: true });

    await expect(
      client.createRecordCopy({ friend_id: 1, release_id: "r1", label: "Copy 2" }),
    ).resolves.toEqual(copy);
    await expect(client.updateRecordCopy(3, { friend_id: 1, notes: "Warped" })).resolves.toEqual(
      copy,
    );
    await expect(client.deleteRecordCopy(3, 1)).resolves.toEqual(copy);

    expect(requestMock.mock.calls.map(([config]) => config)).toEqual([
      {
        method: "POST",
        url: "/record-copies",
        data: { friend_id: 1, release_id: "r1", label: "Copy 2" },
        params: undefined,
      },
      {
        method: "PATCH",
        url: "/record-copies/3",
        data: { friend_id: 1, notes: "Warped" },
        params: undefined,
      },
      { method: "DELETE", url: "/record-copies/3", data: undefined, params: { friend_id: 1 } },
    ]);
  });

  it("updateDefaultRecordCopy patches the default by release", async () => {
    const client = clientReturning({ copy });

    await expect(
      client.updateDefaultRecordCopy({ friend_id: 1, release_id: "r1", label: "DJ copy" }),
    ).resolves.toEqual(copy);
    expect(requestMock).toHaveBeenCalledWith({
      method: "PATCH",
      url: "/record-copies/default",
      data: { friend_id: 1, release_id: "r1", label: "DJ copy" },
      params: undefined,
    });
  });

  it("listRecordActions defaults paging and forwards filters", async () => {
    const client = clientReturning({ items: [action], limit: 50, offset: 0 });

    await client.listRecordActions(3, { friend_id: 1, include_voided: true });

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/record-copies/3/actions",
      data: undefined,
      params: {
        friend_id: 1,
        action_type: undefined,
        include_voided: true,
        limit: 50,
        offset: 0,
      },
    });
  });

  it("logRecordAction posts the action against a release", async () => {
    const client = clientReturning({ action, copy });

    await expect(
      client.logRecordAction({
        friend_id: 1,
        release_id: "r1",
        action_type: "sleeved",
        sleeve_type: "poly-rice-paper-poly",
      }),
    ).resolves.toEqual({ action, copy });
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/record-actions",
      data: {
        friend_id: 1,
        release_id: "r1",
        action_type: "sleeved",
        sleeve_type: "poly-rice-paper-poly",
      },
      params: undefined,
    });
  });

  it("voidRecordAction drops the envelope's success flag", async () => {
    const client = clientReturning({ success: true, action, copy });

    await expect(client.voidRecordAction(11, 1)).resolves.toEqual({ action, copy });
    expect(requestMock).toHaveBeenCalledWith({
      method: "DELETE",
      url: "/record-actions/11",
      data: undefined,
      params: { friend_id: 1 },
    });
  });

  it("listRecordCare and getRecordCareSummary pass every filter through", async () => {
    const client = clientReturning({});

    await client.listRecordCare({ friend_id: 1, status: "overdue", overdue_days: 90 });
    await client.getRecordCareSummary({ friend_id: 1, needs_sleeve: "poly" });

    expect(requestMock.mock.calls.map(([config]) => config)).toEqual([
      {
        method: "GET",
        url: "/record-copies/care",
        data: undefined,
        params: {
          friend_id: 1,
          status: "overdue",
          overdue_days: 90,
          needs_sleeve: undefined,
          sleeve_type: undefined,
          limit: 50,
          offset: 0,
        },
      },
      {
        method: "GET",
        url: "/record-copies/care/summary",
        data: undefined,
        params: { friend_id: 1, overdue_days: undefined, needs_sleeve: "poly" },
      },
    ]);
  });

  it("pullRecordCareStack posts the pull and returns the envelope", async () => {
    const client = clientReturning({ stack: { id: 5 }, created: false });

    await expect(
      client.pullRecordCareStack({ friend_id: 1, size: 10, source: "cli" }),
    ).resolves.toEqual({ stack: { id: 5 }, created: false });
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/record-care/stacks",
      data: { friend_id: 1, size: 10, source: "cli" },
      params: undefined,
    });
  });

  it("listRecordCareStacks defaults paging and forwards the status", async () => {
    const client = clientReturning({ items: [], limit: 20, offset: 0 });

    await client.listRecordCareStacks({ friend_id: 1, status: "open" });
    await client.listRecordCareStacks({ friend_id: 1, limit: 5, offset: 10 });

    expect(requestMock.mock.calls.map(([config]) => config)).toEqual([
      {
        method: "GET",
        url: "/record-care/stacks",
        data: undefined,
        params: { friend_id: 1, status: "open", limit: 20, offset: 0 },
      },
      {
        method: "GET",
        url: "/record-care/stacks",
        data: undefined,
        params: { friend_id: 1, status: undefined, limit: 5, offset: 10 },
      },
    ]);
  });

  it("getRecordCareStack and discardRecordCareStack unwrap the stack", async () => {
    const stack = { id: 5, stack_no: 2 };
    const client = clientReturning({ success: true, stack });

    await expect(client.getRecordCareStack(5, 1)).resolves.toEqual(stack);
    await expect(client.discardRecordCareStack(5, 1)).resolves.toEqual(stack);

    expect(requestMock.mock.calls.map(([config]) => config)).toEqual([
      { method: "GET", url: "/record-care/stacks/5", data: undefined, params: { friend_id: 1 } },
      {
        method: "DELETE",
        url: "/record-care/stacks/5",
        data: undefined,
        params: { friend_id: 1 },
      },
    ]);
  });

  it("replaceRecordCareStackItem and replaceRecordCareStackItems post to the stack's replace routes", async () => {
    const result = { stack: { id: 5 }, replacements: [], session_id: 8 };
    const client = clientReturning(result);
    const done = {
      friend_id: 1,
      reason: "done" as const,
      action_types: ["cleaned" as const],
      occurred_at: "2025-03-01T12:00:00.000Z",
      occurred_at_precision: "month" as const,
    };

    await expect(client.replaceRecordCareStackItem(5, 21, done)).resolves.toEqual(result);
    await expect(
      client.replaceRecordCareStackItems(5, { ...done, item_ids: [21, 22] }),
    ).resolves.toEqual(result);

    expect(requestMock.mock.calls.map(([config]) => config)).toEqual([
      {
        method: "POST",
        url: "/record-care/stacks/5/items/21/replace",
        data: done,
        params: undefined,
      },
      {
        method: "POST",
        url: "/record-care/stacks/5/replace",
        data: { ...done, item_ids: [21, 22] },
        params: undefined,
      },
    ]);
  });

  it("logRecordCareSession posts the batch", async () => {
    const result = { session: { id: 5 }, actions: [action], copies: [copy] };
    const client = clientReturning(result);
    const input = {
      friend_id: 1,
      stack_id: 5,
      action_types: ["cleaned" as const, "sleeved" as const],
      sleeve_type: "poly" as const,
      details: { method: "vacuum" as const },
      source: "cli" as const,
    };

    await expect(client.logRecordCareSession(input)).resolves.toEqual(result);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/record-care/sessions",
      data: input,
      params: undefined,
    });
  });

  it("voidRecordCareSession posts the friend and drops the success flag", async () => {
    const client = clientReturning({ success: true, session: { id: 5 }, actions: [], copies: [] });

    await expect(client.voidRecordCareSession(5, 1)).resolves.toEqual({
      session: { id: 5 },
      actions: [],
      copies: [],
    });
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/record-care/sessions/5/void",
      data: { friend_id: 1 },
      params: undefined,
    });
  });

  it("listRecordCareLog defaults paging", async () => {
    const client = clientReturning({ items: [], total: 0, limit: 20, offset: 0 });

    await client.listRecordCareLog({ friend_id: 1 });
    await client.listRecordCareLog({ friend_id: 1, limit: 5, offset: 5 });

    expect(requestMock.mock.calls.map(([config]) => config)).toEqual([
      {
        method: "GET",
        url: "/record-care/sessions",
        data: undefined,
        params: { friend_id: 1, limit: 20, offset: 0 },
      },
      {
        method: "GET",
        url: "/record-care/sessions",
        data: undefined,
        params: { friend_id: 1, limit: 5, offset: 5 },
      },
    ]);
  });
});

describe("genre administration", () => {
  it("creates a custom genre", async () => {
    const genre = { id: "g", name: "Dub", parent_id: "root", source: "custom", slug: "dub" };
    const client = clientReturning(genre);
    await expect(client.createGenre({ name: "Dub", parent_id: "root" })).resolves.toEqual(genre);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/genres",
        data: { name: "Dub", parent_id: "root" },
      }),
    );
  });
  it("renames or moves a genre to root", async () => {
    const client = clientReturning({});
    await client.updateGenre("g/1", { name: "Dub", parent_id: null });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "PATCH",
        url: "/genres/g%2F1",
        data: { name: "Dub", parent_id: null },
      }),
    );
  });
  it("adds an alias", async () => {
    const client = clientReturning({ success: true });
    await expect(client.addGenreAlias("g/1", "Dub music")).resolves.toEqual({ success: true });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/genres/g%2F1/aliases",
        data: { alias: "Dub music" },
      }),
    );
  });
  it("merges genres", async () => {
    const result = { success: true, merged_genre_id: "g", survivor_genre_id: "target" };
    const client = clientReturning(result);
    await expect(client.mergeGenres("g/1", "target")).resolves.toEqual(result);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/genres/g%2F1/merge",
        data: { target_id: "target" },
      }),
    );
  });
});

describe("genre reconciliation", () => {
  it("starts a run with options, or with none", async () => {
    const client = clientReturning({ id: "run" });
    await expect(client.startGenreReconciliation({ ai: false, limit: 10 })).resolves.toEqual({
      id: "run",
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/genres/reconciliation/runs",
        data: { ai: false, limit: 10 },
      }),
    );
    await client.startGenreReconciliation();
    expect(requestMock).toHaveBeenLastCalledWith(expect.objectContaining({ data: {} }));
  });
  it("reads a run and the coverage report", async () => {
    const client = clientReturning({});
    await client.getGenreReconciliationRun("r/1");
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ method: "GET", url: "/genres/reconciliation/runs/r%2F1" }),
    );
    await client.getGenreReconciliationCoverage();
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "GET",
        url: "/genres/reconciliation/coverage",
        params: undefined,
      }),
    );
    await client.getGenreReconciliationCoverage(6);
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: { friend_id: 6 } }),
    );
  });
  it("lists proposals with filters as query parameters", async () => {
    const client = clientReturning({ proposals: [], total: 0 });
    await expect(client.listGenreProposals({ status: "pending", limit: 5 })).resolves.toEqual({
      proposals: [],
      total: 0,
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        url: "/genres/proposals",
        params: { status: "pending", limit: 5 },
      }),
    );
    await client.listGenreProposals();
    expect(requestMock).toHaveBeenLastCalledWith(expect.objectContaining({ params: {} }));
  });
  it("updates a proposal", async () => {
    const client = clientReturning({ id: "p" });
    await client.updateGenreProposal("p/1", { status: "accepted" });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "PATCH",
        url: "/genres/proposals/p%2F1",
        data: { status: "accepted" },
      }),
    );
  });
  it("applies all approved proposals, or only the ones named", async () => {
    const client = clientReturning({ proposals_applied: 1 });
    await client.applyGenreProposals();
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ method: "POST", url: "/genres/proposals/apply", data: {} }),
    );
    await client.applyGenreProposals(["p"]);
    expect(requestMock).toHaveBeenLastCalledWith(expect.objectContaining({ data: { ids: ["p"] } }));
    await client.applyGenreProposals(undefined, 6);
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { friend_id: 6 } }),
    );
  });
});

describe("genre proposal review", () => {
  it("records decisions as one batch", async () => {
    const result = { proposals: [], previous: [] };
    const client = clientReturning(result);
    await expect(client.decideGenreProposals([{ id: "p", status: "accepted" }])).resolves.toEqual(
      result,
    );
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/genres/proposals/decisions",
        data: { decisions: [{ id: "p", status: "accepted" }] },
      }),
    );
  });
  it("restores snapshots", async () => {
    const client = clientReturning({ restored: 1 });
    const snapshot = {
      id: "p",
      status: "pending" as const,
      action: "map" as const,
      target_genre_ids: [],
      proposed_genre_name: null,
      proposed_parent_id: null,
      method: "ai" as const,
    };
    await expect(client.restoreGenreProposals([snapshot])).resolves.toEqual({ restored: 1 });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/genres/proposals/restore",
        data: { snapshots: [snapshot] },
      }),
    );
  });
  it("unwraps a proposal's example tracks", async () => {
    const client = clientReturning({ tracks: [{ track_id: "1" }] });
    await expect(client.getGenreProposalTracks("p/1", { friend_id: 6, limit: 3 })).resolves.toEqual(
      [{ track_id: "1" }],
    );
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        url: "/genres/proposals/p%2F1/tracks",
        params: { friend_id: 6, limit: 3 },
      }),
    );
    await client.getGenreProposalTracks("p");
    expect(requestMock).toHaveBeenLastCalledWith(expect.objectContaining({ params: {} }));
  });
});

describe("server-player API", () => {
  it("lists players/engines, reads snapshots and devices, and posts revisioned commands", async () => {
    const player = { id: "lounge", revision: 2 };
    requestMock.mockResolvedValue({ data: { players: [player] } });
    const client = new GroovenetClient({
      baseUrl: "https://example.test",
      playerApiKey: "player-secret",
    });
    expect(await client.listServerPlayers()).toEqual([player]);
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: "GET", url: "/players" }),
    );
    requestMock.mockResolvedValueOnce({ data: { engines: ["primary"] } });
    expect(await client.listPlayerEngines()).toEqual(["primary"]);
    requestMock.mockResolvedValueOnce({ data: player });
    await client.createServerPlayer({ id: "lounge", name: "Lounge", engine_id: "primary" });
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/players",
        data: { id: "lounge", name: "Lounge", engine_id: "primary" },
      }),
    );
    requestMock.mockResolvedValueOnce({ data: player });
    await client.getServerPlayer("lounge");
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: "GET", url: "/players/lounge" }),
    );
    requestMock.mockResolvedValueOnce({ data: { player } });
    await client.commandServerPlayer("lounge", { type: "pause", expected_revision: 2 });
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/players/lounge/commands",
        data: { type: "pause", expected_revision: 2 },
      }),
    );
    const replacement = {
      type: "queue.replace" as const,
      expected_revision: 2,
      entries: [{ id: "11111111-1111-4111-8111-111111111111", track_id: "track", friend_id: 1 }],
      current_entry_id: "11111111-1111-4111-8111-111111111111",
      position: 42,
      play: true,
    };
    requestMock.mockResolvedValueOnce({ data: { player } });
    await client.commandServerPlayer("lounge", replacement);
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/players/lounge/commands",
        data: replacement,
      }),
    );
    requestMock.mockResolvedValueOnce({ data: { player } });
    await client.commandServerPlayer("lounge", { type: "pause" });
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/players/lounge/commands",
        data: { type: "pause" },
      }),
    );
    requestMock.mockResolvedValueOnce({ data: { devices: [] } });
    expect(await client.listServerPlayerDevices("lounge")).toEqual([]);
  });
});

describe("server player credentials and events", () => {
  it("requires a separate key for reads, writes and streams", async () => {
    const client = new GroovenetClient({ baseUrl: "https://example.test", apiKey: "collection" });
    await expect(client.listServerPlayers()).rejects.toThrow("player_api_key");
    await expect(
      client.commandServerPlayer("room", { type: "pause", expected_revision: 1 }),
    ).rejects.toThrow("player_api_key");
    await expect(
      client.serverPlayerEvents("room", new AbortController().signal).next(),
    ).rejects.toThrow("player_api_key");
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("overrides collection auth and refuses redirects on player endpoints", async () => {
    const client = new GroovenetClient({
      baseUrl: "https://example.test",
      apiKey: "collection",
      playerApiKey: "household",
    });
    requestMock.mockResolvedValue({ data: { players: [] } });
    await client.listServerPlayers();
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ headers: { Authorization: "Bearer household" }, maxRedirects: 0 }),
    );
    await client.getTrack("track", 1);
    expect(requestMock.mock.calls.at(-1)?.[0].headers).toBeUndefined();
  });

  it("preserves structured server error codes", async () => {
    isAxiosErrorMock.mockReturnValue(true);
    requestMock.mockRejectedValue({
      response: { data: { error: "Stale state", code: "REVISION_CONFLICT" } },
    });
    const client = new GroovenetClient({
      baseUrl: "https://example.test",
      playerApiKey: "household",
    });
    await expect(client.getServerPlayer("room")).rejects.toThrow("[REVISION_CONFLICT] Stale state");
  });

  it("parses SSE across chunks, ignores comments, validates events and closes streams", async () => {
    const { Readable } = await import("node:stream");
    const position = {
      type: "position",
      player_id: "room",
      revision: 1,
      current_entry_id: null,
      position: 2,
      duration: null,
      observed_at: "now",
      worker_instance: "00000000-0000-4000-8000-000000000001",
      sequence: 1,
    };
    const stream = Readable.from([
      ": heartbeat\r\nevent: position\r\ndata:",
      ` ${JSON.stringify(position)}\r\n\r\n`,
      "\n",
    ]);
    requestMock.mockResolvedValue({ data: stream });
    const client = new GroovenetClient({
      baseUrl: "https://example.test",
      playerApiKey: "household",
    });
    const signal = new AbortController().signal;
    const events = [];
    for await (const event of client.serverPlayerEvents("room", signal)) events.push(event);
    expect(events).toEqual([position]);
    expect(stream.destroyed).toBe(true);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/players/room/events",
        responseType: "stream",
        signal,
        headers: { Accept: "text/event-stream", Authorization: "Bearer household" },
      }),
    );
    const invalid = Readable.from(["data: {}\n\n"]);
    requestMock.mockResolvedValue({ data: invalid });
    await expect(client.serverPlayerEvents("room", signal).next()).rejects.toThrow();
    expect(invalid.destroyed).toBe(true);
  });
});

describe("getArtwork", () => {
  it("resolves local uploads at the app origin and retains collection auth", async () => {
    const client = new GroovenetClient({
      baseUrl: "https://home.test/api",
      apiKey: "collection",
      caCert: caFile,
    });
    requestMock.mockResolvedValue({ data: new Uint8Array([1, 2, 3]).buffer });
    expect(await client.getArtwork("/uploads/cover.png")).toEqual(Buffer.from([1, 2, 3]));
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        url: "https://home.test/uploads/cover.png",
        responseType: "arraybuffer",
        timeout: 5000,
        maxContentLength: 4194304,
        maxRedirects: 0,
        headers: { Authorization: "Bearer collection" },
      }),
    );
    expect(requestMock.mock.calls[0][0]).not.toHaveProperty("httpsAgent");
  });

  it("omits credentials and verifies TLS for external hosts, even with a custom CA configured", async () => {
    const client = new GroovenetClient({
      baseUrl: "https://home.test/api",
      apiKey: "secret",
      playerApiKey: "admin",
      caCert: caFile,
    });
    requestMock.mockResolvedValue({ data: Buffer.from("png") });
    await client.getArtwork("https://cdn.test/cover.jpg");
    expect(requestMock.mock.calls[0][0]).toMatchObject({
      url: "https://cdn.test/cover.jpg",
      headers: { Authorization: null },
      maxRedirects: 0,
    });
    expect(requestMock.mock.calls[0][0].httpsAgent.options.rejectUnauthorized).not.toBe(false);
  });

  it("works without collection credentials and propagates load failures", async () => {
    const client = clientReturning(Buffer.from("png"));
    await client.getArtwork("/cover.jpg");
    expect(requestMock.mock.calls[0][0].headers).toEqual({ Authorization: undefined });
    requestMock.mockRejectedValueOnce(new Error("offline"));
    await expect(client.getArtwork("/cover.jpg")).rejects.toThrow("offline");
  });

  it.each(["file:///etc/passwd", "data:image/png;base64,aA==", "https://user:pass@cdn.test/a"])(
    "rejects %s",
    async (source) => {
      await expect(clientReturning(null).getArtwork(source)).rejects.toThrow("Invalid artwork URL");
      expect(requestMock).not.toHaveBeenCalled();
    },
  );
});

it("requests the record care queue and progress with exact optional queries", async () => {
  const client = clientReturning({});
  await client.getRecordCareQueue({ friend_id: 7 });
  await client.getRecordCareQueue({ friend_id: 7, month: "2026-10", limit: 5, offset: 10 });
  await client.getRecordCareProgress({ friend_id: 7 });
  await client.getRecordCareProgress({ friend_id: 7, stack_size: 5 });
  expect(requestMock.mock.calls.map(([config]) => config)).toEqual([
    { method: "GET", url: "/record-care/queue", data: undefined, params: { friend_id: 7 } },
    {
      method: "GET",
      url: "/record-care/queue",
      data: undefined,
      params: { friend_id: 7, month: "2026-10", limit: 5, offset: 10 },
    },
    { method: "GET", url: "/record-care/progress", data: undefined, params: { friend_id: 7 } },
    {
      method: "GET",
      url: "/record-care/progress",
      data: undefined,
      params: { friend_id: 7, stack_size: 5 },
    },
  ]);
});

describe("GroovenetClient storage orphans", () => {
  it("reads the latest scan with paging", async () => {
    const client = clientReturning({ running: false });
    await client.getStorageOrphans({ limit: 50, files_offset: 10 });
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/system/storage/orphans",
      data: undefined,
      params: { limit: 50, files_offset: 10 },
    });
  });

  it("reads with no paging by default", async () => {
    const client = clientReturning({ running: false });
    await client.getStorageOrphans();
    expect(requestMock).toHaveBeenCalledWith(expect.objectContaining({ params: {} }));
  });

  it("starts a scan", async () => {
    const client = clientReturning({ started: true, running: true });
    expect(await client.startStorageOrphanScan()).toEqual({ started: true, running: true });
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/system/storage/orphans/scan",
      data: undefined,
      params: undefined,
    });
  });
});

describe("GroovenetClient audio trash (#1719)", () => {
  it("moves orphans or passed albums to the trash", async () => {
    const client = clientReturning({ files: 2 });
    await client.trashStorageOrphans({ all_passed: true, dry_run: true });
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/system/storage/orphans/trash",
      data: { all_passed: true, dry_run: true },
      params: undefined,
    });
  });

  it("lists the trash, and restores or empties it", async () => {
    const client = clientReturning({ batches: [] });
    await client.getStorageTrash();
    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/system/storage/trash",
      data: undefined,
      params: undefined,
    });
    await client.updateStorageTrash({ action: "restore", batch_id: "b" });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/system/storage/trash",
      data: { action: "restore", batch_id: "b" },
      params: undefined,
    });
  });
});

describe("GroovenetClient artist reconcile", () => {
  it("posts a dry run with its scope", async () => {
    const client = clientReturning({ dry_run: true });
    expect(await client.reconcileArtists({ dry_run: true, friend_id: 6 })).toEqual({
      dry_run: true,
    });
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/artists/reconcile",
      data: { dry_run: true, friend_id: 6 },
      params: undefined,
    });
  });

  it("posts an empty body for a full run", async () => {
    const client = clientReturning({ dry_run: false });
    await client.reconcileArtists();
    expect(requestMock).toHaveBeenCalledWith(expect.objectContaining({ data: {} }));
  });
});

describe("GroovenetClient artists (#710)", () => {
  it("searches artists with the query as params", async () => {
    const client = clientReturning({ items: [], total: 0, limit: 50, offset: 0, query: "" });
    expect((await client.searchArtists()).total).toBe(0);
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: "GET", url: "/artists", params: {} }),
    );
    await client.searchArtists({ q: "mirlos", friend_id: 6, include_placeholders: true, limit: 5 });
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: { q: "mirlos", friend_id: 6, include_placeholders: true, limit: 5 },
      }),
    );
  });

  it("gets one artist by encoded slug, scoped to a friend", async () => {
    const client = clientReturning({ artist: { slug: "a/b" } });
    expect((await client.getArtist("a/b", 6)).artist.slug).toBe("a/b");
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: "GET", url: "/artists/a%2Fb", params: { friend_id: 6 } }),
    );
    await client.getArtist("los-mirlos");
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: "/artists/los-mirlos" }),
    );
  });
});

describe("artist review", () => {
  it("lists queue pages and specific artist evidence", async () => {
    const client = clientReturning({ items: [] });
    expect(await client.listArtistReview()).toEqual({ items: [] });
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: "GET", url: "/artists/review", params: {} }),
    );
    await client.listArtistReview({ artist_id: 7, limit: 5, offset: 10 });
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: { artist_id: 7, limit: 5, offset: 10 } }),
    );
  });
  it("fetches a split proposal", async () => {
    const client = clientReturning({ credits: [] });
    expect(await client.getArtistSplitProposal(7)).toEqual({ credits: [] });
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: "GET", url: "/artists/review/7/split-proposal" }),
    );
  });
  it("sends review decisions and dry runs", async () => {
    const client = clientReturning({
      dry_run: false,
      decision: { action: "accept", artist_id: 7 },
    });
    const decision = { action: "accept" as const, artist_id: 7 };
    await client.reviewArtist(decision);
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/artists/review",
        data: { decision, dry_run: false },
      }),
    );
    await client.reviewArtist(decision, true);
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { decision, dry_run: true } }),
    );
  });
});

describe("household tokens", () => {
  it("uses the existing apiKey bearer path with an optional environment override", () => {
    vi.stubEnv("GROOVENET_TOKEN", "environment");
    try {
      const config = { baseUrl: "https://app.test", apiKey: "configured" };
      new GroovenetClient(config);
      expect(createMock.mock.lastCall?.[0]).toMatchObject({
        headers: { Authorization: "Bearer environment" },
      });
      expect(config.apiKey).toBe("configured");
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("sends the token only for same-origin artwork", async () => {
    requestMock.mockResolvedValue({ data: new Uint8Array([1]) });
    const client = new GroovenetClient({ baseUrl: "https://app.test/api", apiKey: "secret" });
    await client.getArtwork("https://app.test/image.jpg");
    expect(requestMock.mock.lastCall?.[0]).toMatchObject({
      headers: { Authorization: "Bearer secret" },
    });
    await client.getArtwork("https://other.test/image.jpg");
    expect(requestMock.mock.lastCall?.[0]).toMatchObject({ headers: { Authorization: null } });
  });
});

it("treats an empty GROOVENET_TOKEN as absent, preserving configured keys", () => {
  vi.stubEnv("GROOVENET_TOKEN", "");
  try {
    new GroovenetClient({ baseUrl: "https://app.test", apiKey: "legacy" });
    expect(createMock.mock.lastCall?.[0]).toMatchObject({
      headers: { Authorization: "Bearer legacy" },
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

describe("artist image and bio", () => {
  it("updates a bio and clears it explicitly", async () => {
    const client = clientReturning({ bio: "" });
    expect(await client.updateArtistBio("a/b", "")).toEqual({ bio: "" });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "PATCH",
      url: "/artists/a%2Fb/about",
      data: { bio: "" },
      params: undefined,
    });
  });
  it("uploads a multipart file without JSON headers or redirect replay", async () => {
    const client = clientReturning({ image_url: "/local" });
    await client.uploadArtistImage("a/b", new Blob(["image"], { type: "image/png" }));
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/artists/a%2Fb/image",
      data: expect.any(FormData),
      headers: { "Content-Type": undefined },
      maxRedirects: 0,
    });
    expect(requestMock.mock.calls[0][0].data.get("file").size).toBe(5);
  });
  it("starts a default or scoped backfill and reads the run", async () => {
    const client = clientReturning({ run_id: "r" });
    await client.startArtistAboutBackfill();
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/artists/about/backfill",
      data: {},
      params: undefined,
    });
    await client.startArtistAboutBackfill({ friend_id: 6, limit: 10 });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/artists/about/backfill",
      data: { friend_id: 6, limit: 10 },
      params: undefined,
    });
    await client.getArtistAboutBackfillRun("a/b");
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/artists/about/backfill/a%2Fb",
      data: undefined,
      params: undefined,
    });
  });
});

describe("artist open data (#1333)", () => {
  const call = (method: string, url: string, data?: unknown) => ({
    method,
    url,
    data,
    params: undefined,
  });
  it("chooses images, hides Wikipedia and switches the setting", async () => {
    const client = clientReturning({});
    await client.chooseArtistImage("a/b", "commons");
    expect(requestMock).toHaveBeenLastCalledWith(
      call("PUT", "/artists/a%2Fb/image/choice", { choice: "commons" }),
    );
    await client.chooseArtistImage("a", null);
    expect(requestMock).toHaveBeenLastCalledWith(
      call("PUT", "/artists/a/image/choice", { choice: null }),
    );
    await client.updateArtistWikipedia("a", true);
    expect(requestMock).toHaveBeenLastCalledWith(
      call("PATCH", "/artists/a/wikipedia", { hidden: true }),
    );
    await client.getOpenDataSettings();
    expect(requestMock).toHaveBeenLastCalledWith(call("GET", "/settings/open-data"));
    await client.updateOpenDataSettings(false);
    expect(requestMock).toHaveBeenLastCalledWith(
      call("PUT", "/settings/open-data", { enabled: false }),
    );
  });
  it("starts a scoped open-data backfill and reads the run", async () => {
    const client = clientReturning({ run_id: "r" });
    await client.startArtistContextBackfill();
    expect(requestMock).toHaveBeenLastCalledWith(call("POST", "/artists/context/backfill", {}));
    await client.startArtistContextBackfill({ friend_id: 6, limit: 10 });
    expect(requestMock).toHaveBeenLastCalledWith(
      call("POST", "/artists/context/backfill", { friend_id: 6, limit: 10 }),
    );
    await client.getArtistContextBackfillRun("a/b");
    expect(requestMock).toHaveBeenLastCalledWith(call("GET", "/artists/context/backfill/a%2Fb"));
  });
  it("reads album context, hides its summary and runs the album backfill (#1371)", async () => {
    const client = clientReturning({ run_id: "r" });
    await client.getAlbumContext("1/x", 6);
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/albums/1%2Fx/context",
      data: undefined,
      params: { friend_id: 6 },
    });
    await client.updateAlbumWikipedia("1/x", 6, true);
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "PATCH",
      url: "/albums/1%2Fx/wikipedia",
      data: { hidden: true },
      params: { friend_id: 6 },
    });
    await client.startAlbumContextBackfill();
    expect(requestMock).toHaveBeenLastCalledWith(call("POST", "/albums/context/backfill", {}));
    await client.startAlbumContextBackfill({ friend_id: 6, release_id: "737224" });
    expect(requestMock).toHaveBeenLastCalledWith(
      call("POST", "/albums/context/backfill", { friend_id: 6, release_id: "737224" }),
    );
    await client.getAlbumContextBackfillRun("a/b");
    expect(requestMock).toHaveBeenLastCalledWith(call("GET", "/albums/context/backfill/a%2Fb"));
  });
});

describe("album extracted facts (#1334)", () => {
  const call = (method: string, url: string, data?: unknown) => ({
    method,
    url,
    data,
    params: undefined,
  });
  it("calls the local-model routes", async () => {
    const client = clientReturning({ run_id: "r" });
    await client.getLocalModelSettings();
    expect(requestMock).toHaveBeenLastCalledWith(call("GET", "/settings/local-model"));
    await client.updateLocalModelSettings(true);
    expect(requestMock).toHaveBeenLastCalledWith(
      call("PUT", "/settings/local-model", { enabled: true }),
    );
    await client.getAlbumExtractedFacts("1/x", 6);
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/albums/1%2Fx/extracted-facts",
      data: undefined,
      params: { friend_id: 6 },
    });
    await client.updateAlbumExtractedFact("1/x", 6, 3, { hidden: true });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "PATCH",
      url: "/albums/1%2Fx/extracted-facts/3",
      data: { hidden: true },
      params: { friend_id: 6 },
    });
    await client.estimateAlbumFactsBackfill();
    await client.estimateAlbumFactsBackfill({ friend_id: 6, limit: 5, force: true });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/albums/extracted-facts/backfill/estimate",
      data: undefined,
      params: { friend_id: 6, limit: 5, release_id: undefined, force: true },
    });
    await client.startAlbumFactsBackfill();
    expect(requestMock).toHaveBeenLastCalledWith(
      call("POST", "/albums/extracted-facts/backfill", {}),
    );
    await client.startAlbumFactsBackfill({ friend_id: 6, limit: 2 });
    await client.getAlbumFactsBackfillRun("a/b");
    expect(requestMock).toHaveBeenLastCalledWith(
      call("GET", "/albums/extracted-facts/backfill/a%2Fb"),
    );
  });
});

describe("GroovenetClient wantlist writes (#1416)", () => {
  it("adds a release, with notes only when given", async () => {
    const client = clientReturning({ release_id: "9", outcome: "added" });
    expect((await client.addToWantlist("9", { notes: "first press" })).outcome).toBe("added");
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/wantlist",
      data: { release_id: "9", notes: "first press" },
      params: undefined,
    });
    await client.addToWantlist("9");
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/wantlist",
      data: { release_id: "9" },
      params: undefined,
    });
  });

  it("removes a release", async () => {
    const client = clientReturning({ release_id: "9", outcome: "removed" });
    expect((await client.removeFromWantlist("9")).outcome).toBe("removed");
    expect(requestMock).toHaveBeenCalledWith({
      method: "DELETE",
      url: "/wantlist/9",
      data: undefined,
      params: undefined,
    });
  });
});

describe("GroovenetClient exploration log (#1437)", () => {
  it("passes a dig's topic and source to the wantlist", async () => {
    const client = clientReturning({ release_id: "9", outcome: "added" });
    await client.addToWantlist("9", { topic: "Afrobeat", source: "genre_explore" });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/wantlist",
      data: { release_id: "9", topic: "Afrobeat", source: "genre_explore" },
      params: undefined,
    });
    await client.removeFromWantlist("9", { topic: "Afrobeat" });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "DELETE",
      url: "/wantlist/9",
      data: undefined,
      params: { topic: "Afrobeat" },
    });
  });

  it("logs a batch of events", async () => {
    const client = clientReturning({ logged: 1 });
    const events = [{ kind: "passed" as const, topic: "Afrobeat", discogs_master_id: 12 }];
    expect(await client.logExplorations(events)).toEqual({ logged: 1 });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/explorations/events",
      data: { events },
      params: undefined,
    });
  });

  it("reads the log with only the filters given", async () => {
    const client = clientReturning({ events: [] });
    await client.getExplorations();
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/explorations",
      data: undefined,
      params: {},
    });
    await client.getExplorations({
      topic: "Afrobeat",
      kind: ["passed", "wanted"],
      since: "2026-12-01T00:00:00Z",
      limit: 20,
    });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/explorations",
      data: undefined,
      params: {
        topic: "Afrobeat",
        kind: "passed,wanted",
        since: "2026-12-01T00:00:00Z",
        limit: 20,
      },
    });
    await client.getExplorations({ kind: [] });
    expect(requestMock).toHaveBeenLastCalledWith(expect.objectContaining({ params: {} }));
  });

  it("reads topics and subject states", async () => {
    const client = clientReturning({ topics: [] });
    await client.getExplorationTopics();
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/explorations/topics",
      data: undefined,
      params: undefined,
    });
    await client.getExplorationSubjects(["master:1", "release:2"]);
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/explorations/subjects",
      data: undefined,
      params: { ids: "master:1,release:2" },
    });
  });
});

describe("GroovenetClient Discogs exploration (#1418)", () => {
  it("reads a discography by Discogs id or slug, with only the flags given", async () => {
    const client = clientReturning({ items: [] });
    await client.getDiscogsDiscography(30724);
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/discogs/artists/30724/discography",
      data: undefined,
      params: {},
    });
    await client.getDiscogsDiscography("fela/kuti", {
      includeOwned: false,
      formats: "all",
      refresh: true,
      maxPages: 2,
    });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/discogs/artists/fela%2Fkuti/discography",
      data: undefined,
      params: { include_owned: false, formats: "all", refresh: true, max_pages: 2 },
    });
  });

  it("reads a label's releases", async () => {
    const client = clientReturning({ items: [] });
    await client.getDiscogsLabelReleases("planet e", { formats: "albums" });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/discogs/labels/planet%20e/releases",
      data: undefined,
      params: { formats: "albums" },
    });
  });

  it("searches by style with a year range and sort", async () => {
    const client = clientReturning({ items: [] });
    await client.searchDiscogs(
      { style: "Afrobeat", year_from: 1970, year_to: 1979, sort: "want" },
      { includeOwned: false },
    );
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/discogs/search",
      data: undefined,
      params: {
        style: "Afrobeat",
        year_from: 1970,
        year_to: 1979,
        sort: "want",
        include_owned: false,
      },
    });
  });

  it("reads a master, with versions on request", async () => {
    const client = clientReturning({ master_id: 1000 });
    expect((await client.getDiscogsMaster(1000)).master_id).toBe(1000);
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/discogs/masters/1000",
      data: undefined,
      params: {},
    });
    await client.getDiscogsMaster("1000", { includeVersions: true, refresh: false });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/discogs/masters/1000",
      data: undefined,
      params: { include_versions: true, refresh: false },
    });
  });

  it("reads an artist's Bandcamp releases, with the dig's topic (#1430)", async () => {
    const client = clientReturning({ state: "ok", releases: [] });
    expect((await client.getArtistBandcamp("orchestre")).state).toBe("ok");
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/artists/orchestre/bandcamp",
      data: undefined,
      params: {},
    });
    await client.getArtistBandcamp(42, { refresh: true, topic: "Afrobeat" });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/artists/42/bandcamp",
      data: undefined,
      params: { refresh: true, topic: "Afrobeat" },
    });
  });
});

describe("Explore (#1438)", () => {
  it("explores a genre, waiting for the build, with only the options given", async () => {
    const client = clientReturning({ topic: "Afrobeat", picks: [] });
    expect(await client.exploreGenre({ genre: "afrobeat" })).toEqual({
      topic: "Afrobeat",
      picks: [],
    });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/explore",
      data: { genre: "afrobeat", wait: true },
      params: undefined,
    });
    await client.exploreGenre(
      { style: "Afrobeat" },
      { limit: 5, offset: 10, refresh: true, requestCap: 30 },
    );
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/explore",
      data: { style: "Afrobeat", wait: true, refresh: true, limit: 5, offset: 10, request_cap: 30 },
      params: undefined,
    });
  });

  it("reads the cached result", async () => {
    const client = clientReturning({ state: "not_built" });
    await client.getExplore({ style: "Afrobeat" });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/explore",
      data: undefined,
      params: { style: "Afrobeat" },
    });
    await client.getExplore({ genre: "afrobeat" }, { limit: 12, offset: 12 });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "GET",
      url: "/explore",
      data: undefined,
      params: { genre: "afrobeat", limit: 12, offset: 12 },
    });
  });

  it("wants a pick by master or release", async () => {
    const client = clientReturning({ outcome: "added" });
    await client.wantExplorePick("Afrobeat", { master_id: 101, release_id: null });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/explore/want",
      data: { topic: "Afrobeat", master_id: 101 },
      params: undefined,
    });
    await client.wantExplorePick("Afrobeat", { release_id: 5 });
    expect(requestMock).toHaveBeenLastCalledWith({
      method: "POST",
      url: "/explore/want",
      data: { topic: "Afrobeat", release_id: 5 },
      params: undefined,
    });
  });
});
