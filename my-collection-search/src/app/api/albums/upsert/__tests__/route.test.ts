vi.mock("@/server/services/genreSimilarityService", () => ({
  triggerGenreSimilarityRefresh: vi.fn(),
}));
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  mockSyncEmbeddings,
  mockWithDbTransaction,
  mockGenTrackId,
  mockSaveAlbumCover,
  mockUpsertAlbum,
  mockGetUsername,
  mockGetAlbumThumbnail,
  mockListTrackIds,
  mockDeleteTracks,
  mockUpsertTrack,
} = vi.hoisted(() => ({
  mockSyncEmbeddings: vi.fn(),
  mockWithDbTransaction: vi.fn(),
  mockGenTrackId: vi.fn(),
  mockSaveAlbumCover: vi.fn(),
  mockUpsertAlbum: vi.fn(),
  mockGetUsername: vi.fn(),
  mockGetAlbumThumbnail: vi.fn(),
  mockListTrackIds: vi.fn(),
  mockDeleteTracks: vi.fn(),
  mockUpsertTrack: vi.fn(),
}));

vi.mock("@/server/services/trackEmbeddingSyncService", () => ({
  syncIdentityEmbeddings: mockSyncEmbeddings,
}));
vi.mock("@/lib/serverDb", () => ({ withDbTransaction: mockWithDbTransaction }));
vi.mock("@/lib/localTrackHelpers", () => ({ generateLocalTrackId: mockGenTrackId }));
vi.mock("@/lib/fileUpload", () => ({ saveAlbumCover: mockSaveAlbumCover }));
const mockReplaceOverrides = vi.hoisted(() => vi.fn());
const mockGetWithTaxonomy = vi.hoisted(() => vi.fn());
const mockUseUploadedCover = vi.hoisted(() => vi.fn());
const mockSetManualOriginalYear = vi.hoisted(() => vi.fn());
vi.mock("@/server/repositories/albumFactsRepository", () => ({
  albumFactsRepository: { setManualOriginalYear: mockSetManualOriginalYear },
}));
vi.mock("@/server/services/albumArtworkService", () => ({
  albumArtworkService: { useUploadedCover: mockUseUploadedCover },
}));
vi.mock("@/server/services/albumUpsertService", () => ({ upsertAlbum: mockUpsertAlbum }));
vi.mock("@/server/repositories/albumRepository", () => ({
  albumRepository: {
    getFriendUsernameById: mockGetUsername,
    replaceTaxonomyOverrides: mockReplaceOverrides,
    getAlbumWithTaxonomy: mockGetWithTaxonomy,
    getAlbumThumbnail: mockGetAlbumThumbnail,
    listTrackIdsForAlbum: mockListTrackIds,
    deleteTracksByIds: mockDeleteTracks,
    upsertTrackByTrackIdUsername: mockUpsertTrack,
  },
}));

import { POST } from "../route";
import { trackRatingRepository } from "@/server/repositories/trackRatingRepository";
import { withViewerRatings } from "@/server/services/trackRatingService";
import { VIEWER } from "@/test/trackRatingMock";

vi.mock(
  "@/server/services/trackRatingService",
  async () => (await import("@/test/trackRatingMock")).trackRatingServiceMock,
);
vi.mock(
  "@/server/repositories/trackRatingRepository",
  async () => (await import("@/test/trackRatingMock")).trackRatingRepositoryMock,
);

// ─── Helpers ──────────────────────────────────────────────────────────────────

const ALBUM = { title: "Album", artist: "Artist", year: "2000" };
const TRACKS = [{ track_id: "t1", title: "Song 1", artist: "Artist" }];

function makeReq(
  fields: {
    release_id?: string;
    album?: unknown;
    tracks?: unknown;
    friend_id?: string;
    cover_art?: File;
    omit?: string[];
  } = {},
) {
  const fd = new FormData();
  const omit = fields.omit ?? [];
  if (!omit.includes("release_id")) fd.set("release_id", fields.release_id ?? "r1");
  if (!omit.includes("album")) fd.set("album", JSON.stringify(fields.album ?? ALBUM));
  if (!omit.includes("tracks")) fd.set("tracks", JSON.stringify(fields.tracks ?? TRACKS));
  if (!omit.includes("friend_id")) fd.set("friend_id", fields.friend_id ?? "1");
  if (fields.cover_art) fd.set("cover_art", fields.cover_art);
  return new NextRequest("http://localhost/api/albums/upsert", {
    method: "POST",
    body: fd,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockGetWithTaxonomy.mockResolvedValue({
    release_id: "r1",
    genres: ["Latin"],
    styles: ["Cumbia"],
  });
  mockSyncEmbeddings.mockResolvedValue({ queued: 0 });
  mockWithDbTransaction.mockImplementation(async (cb: (c: unknown) => unknown) => cb({}));
  mockGenTrackId.mockReturnValue("local-trk-new");
  mockGetUsername.mockResolvedValue("alice");
  mockGetAlbumThumbnail.mockResolvedValue(null);
  mockListTrackIds.mockResolvedValue([]);
  mockDeleteTracks.mockResolvedValue(undefined);
  mockUpsertAlbum.mockResolvedValue({ release_id: "r1" });
  mockUpsertTrack.mockImplementation(async (_c: unknown, row: unknown[]) => ({
    track_id: row[0],
  }));
});

// ─── Validation ────────────────────────────────────────────────────────────────

describe("POST /api/albums/upsert — validation", () => {
  it("returns 400 when release_id is missing", async () => {
    const res = await POST(makeReq({ omit: ["release_id"] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/missing required/i);
  });

  it("returns 400 when album title/artist are missing", async () => {
    const res = await POST(makeReq({ album: { title: "", artist: "" } }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/title and artist/i);
  });

  it("returns 400 when there are no tracks", async () => {
    const res = await POST(makeReq({ tracks: [] }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when friend_id is not a number", async () => {
    const res = await POST(makeReq({ friend_id: "nope" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/invalid friend_id/i);
  });

  it("returns 400 when a track is missing title/artist", async () => {
    const res = await POST(makeReq({ tracks: [{ track_id: "t1", title: "", artist: "A" }] }));
    expect(res.status).toBe(400);
  });
});

// ─── Cover art + friend lookup ──────────────────────────────────────────────────

describe("POST /api/albums/upsert — cover art and friend lookup", () => {
  it("returns 413 when cover art upload fails", async () => {
    mockSaveAlbumCover.mockRejectedValueOnce(new Error("too big"));
    const cover = new File(["x".repeat(10)], "cover.jpg", { type: "image/jpeg" });
    const res = await POST(makeReq({ cover_art: cover }));
    expect(res.status).toBe(413);
  });

  it("returns 404 when the friend is not found", async () => {
    mockGetUsername.mockResolvedValueOnce(null);
    const res = await POST(makeReq());
    expect(res.status).toBe(404);
    expect((await res.json()).error).toMatch(/friend not found/i);
  });
});

// ─── Track diffing ──────────────────────────────────────────────────────────────

describe("POST /api/albums/upsert — track reconciliation", () => {
  it("deletes existing tracks that are no longer in the update", async () => {
    mockListTrackIds.mockResolvedValueOnce(["t1", "t2", "t3"]);
    const res = await POST(makeReq({ tracks: [{ track_id: "t1", title: "Keep", artist: "A" }] }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deletedTracks).toBe(2);
    expect(mockDeleteTracks).toHaveBeenCalledWith({}, ["t2", "t3"], 1);
  });

  it("does not call delete when nothing needs removing", async () => {
    mockListTrackIds.mockResolvedValueOnce(["t1"]);
    const res = await POST(makeReq({ tracks: [{ track_id: "t1", title: "Keep", artist: "A" }] }));
    expect(res.status).toBe(200);
    expect((await res.json()).deletedTracks).toBe(0);
    expect(mockDeleteTracks).not.toHaveBeenCalled();
  });

  it("refreshes identity embeddings for the upserted tracks", async () => {
    mockUpsertTrack.mockImplementation(async (_c: unknown, row: unknown[]) => ({
      track_id: row[0],
      friend_id: row[1],
    }));
    const res = await POST(makeReq());
    expect(res.status).toBe(200);
    expect(mockSyncEmbeddings).toHaveBeenCalledWith([{ track_id: "t1", friend_id: 1 }]);
  });

  it("generates ids for new tracks that have no track_id", async () => {
    mockListTrackIds.mockResolvedValueOnce([]);
    const res = await POST(makeReq({ tracks: [{ title: "Brand New", artist: "A" }] }));
    expect(res.status).toBe(200);
    expect(mockGenTrackId).toHaveBeenCalledOnce();
    const body = await res.json();
    expect(body.tracks).toEqual([{ track_id: "local-trk-new" }]);
  });
});

describe("POST /api/albums/upsert — ratings (#1283)", () => {
  it("saves the editor's ratings as the current profile's; an absent one is left alone", async () => {
    const client = { tx: true };
    mockWithDbTransaction.mockImplementationOnce(async (cb: (c: unknown) => unknown) => cb(client));
    await POST(
      makeReq({
        tracks: [
          { track_id: "t1", title: "S1", artist: "A", star_rating: 0 },
          { track_id: "t2", title: "S2", artist: "A" },
        ],
      }),
    );
    // 0 clears the viewer's rating; other profiles' are untouched.
    expect(trackRatingRepository.set).toHaveBeenCalledOnce();
    expect(trackRatingRepository.set).toHaveBeenCalledWith(
      VIEWER.id,
      { track_id: "t1", friend_id: 1 },
      0,
      client,
    );
    expect(withViewerRatings).toHaveBeenCalledWith(expect.any(Array), VIEWER);
  });
});

// ─── Error handling ─────────────────────────────────────────────────────────────

describe("POST /api/albums/upsert — error handling", () => {
  it("makes an uploaded cover the displayed art over any Apple Music art (#494)", async () => {
    mockSaveAlbumCover.mockResolvedValueOnce("/uploads/album-covers/u.jpg");
    const cover = new File(["img"], "cover.jpg", { type: "image/jpeg" });

    const res = await POST(makeReq({ cover_art: cover }));
    const body = await res.json();

    expect(mockUseUploadedCover).toHaveBeenCalledWith("r1", 1, "/uploads/album-covers/u.jpg");
    expect(body.album).toMatchObject({
      audio_file_album_art_url: "/uploads/album-covers/u.jpg",
      album_art_source: "upload",
    });
    expect(body.tracks[0].audio_file_album_art_url).toBe("/uploads/album-covers/u.jpg");
  });

  it("leaves the art alone without an upload", async () => {
    await POST(makeReq());
    expect(mockUseUploadedCover).not.toHaveBeenCalled();
  });

  it("returns 500 when the transaction throws", async () => {
    mockWithDbTransaction.mockRejectedValueOnce(new Error("tx failed"));
    const res = await POST(makeReq());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("tx failed");
  });
});

describe("album edit taxonomy layer", () => {
  it("preserves imported values and stores both reset and empty replacements", async () => {
    const res = await POST(
      makeReq({
        album: { ...ALBUM, genre_override_ids: null, style_override_ids: [] },
        friend_id: "7",
      }),
    );
    expect(res.status).toBe(200);
    expect(mockUpsertAlbum).toHaveBeenCalledWith({}, expect.any(Object), {
      preserveSourceTaxonomy: true,
    });
    expect(mockReplaceOverrides).toHaveBeenCalledWith({}, "r1", 7, {
      genre_override_ids: null,
      style_override_ids: [],
    });
    // Track source copies come from the persisted source, not the edit input.
    expect(mockUpsertTrack.mock.calls[0][1].slice(7, 9)).toEqual([["Cumbia"], ["Latin"]]);
  });
  it("leaves the Discogs-sourced dates and URL to the stored row (#847)", async () => {
    expect((await POST(makeReq())).status).toBe(200);
    const albumToUpsert = mockUpsertAlbum.mock.calls[0][1];
    expect(albumToUpsert).not.toHaveProperty("date_added");
    expect(albumToUpsert).not.toHaveProperty("date_changed");
    expect(albumToUpsert).not.toHaveProperty("discogs_url");
  });
  it("keeps a hand-set original year, clears one with null, and leaves it when omitted (#1338)", async () => {
    expect((await POST(makeReq({ album: { ...ALBUM, original_year: 1974 } }))).status).toBe(200);
    expect(mockSetManualOriginalYear).toHaveBeenLastCalledWith({}, "r1", 1, 1974);

    expect((await POST(makeReq({ album: { ...ALBUM, original_year: null } }))).status).toBe(200);
    expect(mockSetManualOriginalYear).toHaveBeenLastCalledWith({}, "r1", 1, null);

    mockSetManualOriginalYear.mockClear();
    expect((await POST(makeReq())).status).toBe(200);
    expect(mockSetManualOriginalYear).not.toHaveBeenCalled();
  });

  it.each([1974.5, 0, 10000, "1974"])(
    "returns a 400 for an original year that is not a year: %s",
    async (original_year) => {
      const res = await POST(makeReq({ album: { ...ALBUM, original_year } }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("original_year must be a whole year, or null");
      expect(mockUpsertAlbum).not.toHaveBeenCalled();
    },
  );

  it("returns a 400 for invalid replacements without editing the album or tracks", async () => {
    const res = await POST(makeReq({ album: { ...ALBUM, genre_override_ids: "Jazz" } }));
    expect(res.status).toBe(400);
    expect(mockUpsertAlbum).not.toHaveBeenCalled();
    expect(mockUpsertTrack).not.toHaveBeenCalled();
  });
});

it("uses empty source copies when the persisted album has no Discogs taxonomy", async () => {
  mockGetWithTaxonomy.mockResolvedValueOnce({
    release_id: "r1",
    effective_genres: [],
    effective_styles: [],
  });
  expect((await POST(makeReq())).status).toBe(200);
  expect(mockUpsertTrack.mock.calls[0][1].slice(7, 9)).toEqual([[], []]);
});
