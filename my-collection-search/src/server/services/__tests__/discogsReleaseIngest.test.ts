import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getTracks: vi.fn((): unknown[] => [{ track_id: "t" }]),
  upsertTracks: vi.fn(),
  getAlbums: vi.fn(),
  upsertAlbums: vi.fn(),
  sync: vi.fn(),
}));
vi.mock("@/lib/serverDb", () => ({ dbPool: {} }));
vi.mock("@/server/services/discogsApiClient", () => ({ hasDiscogsToken: () => false }));
vi.mock("@/server/repositories/albumFactsRepository", () => ({
  albumFactsRepository: { listMissingMasters: vi.fn(async () => []) },
}));
vi.mock("@/server/services/albumFactsService", () => ({ fillMasterYears: vi.fn() }));
vi.mock("@/server/services/discogsManifestService", () => ({
  getTracksFromManifestReleases: mocks.getTracks,
}));
vi.mock("@/server/services/trackUpsertService", () => ({ upsertTracks: mocks.upsertTracks }));
vi.mock("@/server/services/albumUpsertService", () => ({
  getAlbumsFromManifestReleases: mocks.getAlbums,
  upsertAlbums: mocks.upsertAlbums,
}));
vi.mock("@/server/services/trackEmbeddingSyncService", () => ({
  syncIdentityEmbeddings: mocks.sync,
}));

import { ingestReleaseBatch } from "../discogsReleaseIngest";

const opts = { send: vi.fn(), releaseDelayMs: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getTracks.mockReturnValue([{ track_id: "t" }]);
  mocks.upsertTracks.mockResolvedValue({ upserted: [{ track_id: "t" }], errors: [] });
  mocks.sync.mockResolvedValue({ queued: 1 });
});

describe("ingestReleaseBatch() (#1416)", () => {
  it("writes albums as given when no release is a want", async () => {
    mocks.getAlbums.mockResolvedValue([{ release_id: "9" }]);
    mocks.upsertAlbums.mockResolvedValue([{}]);
    const result = await ingestReleaseBatch("dj", ["9"], opts);
    expect(result).toEqual({
      trackErrors: [],
      ingestError: null,
      albumsUpserted: 1,
      albumError: null,
    });
    expect(mocks.upsertAlbums.mock.calls[0][1]).toEqual([{ release_id: "9" }]);
  });

  it("brings a want in as wanted", async () => {
    mocks.getAlbums.mockResolvedValue([{ release_id: "9" }, { release_id: "10" }]);
    mocks.upsertAlbums.mockResolvedValue([{}, {}]);
    await ingestReleaseBatch("dj", ["9", "10"], { ...opts, wantOnlyIds: new Set(["9"]) });
    expect(mocks.upsertAlbums.mock.calls[0][1]).toEqual([
      { release_id: "9", ownership: "wanted" },
      { release_id: "10" },
    ]);
  });

  it("reports an album step failure beside a good track step", async () => {
    mocks.getAlbums.mockRejectedValue(new Error("albums broke"));
    const result = await ingestReleaseBatch("dj", ["9"], opts);
    expect(result).toMatchObject({
      albumError: "albums broke",
      albumsUpserted: 0,
      ingestError: null,
    });
  });

  it("reports a track step failure as the batch's error, with its track failures", async () => {
    mocks.upsertTracks.mockRejectedValue(new Error("tracks broke"));
    expect(await ingestReleaseBatch("dj", ["9"], opts)).toMatchObject({
      ingestError: "tracks broke",
    });
    mocks.upsertTracks.mockRejectedValue("plain");
    expect(await ingestReleaseBatch("dj", ["9"], opts)).toMatchObject({ ingestError: "plain" });
  });
});
