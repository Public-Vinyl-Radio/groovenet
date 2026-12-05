import { beforeEach, describe, expect, it, vi } from "vitest";

const repos = vi.hoisted(() => ({
  findIdByUsername: vi.fn(async (): Promise<number | null> => 6),
  listNotOwnedReleaseIds: vi.fn(async (): Promise<string[]> => []),
  listTrackIdsByFriendAndReleaseIds: vi.fn(async (): Promise<string[]> => ["1-A1"]),
  deleteAlbumsByFriendAndReleaseIds: vi.fn(async () => 1),
  deleteTracksByFriendAndReleaseIds: vi.fn(async () => 2),
}));
vi.mock("@/server/repositories/friendRepository", () => ({
  friendRepository: { findIdByUsername: repos.findIdByUsername },
}));
vi.mock("@/server/repositories/albumOwnershipRepository", () => ({
  albumOwnershipRepository: { listNotOwnedReleaseIds: repos.listNotOwnedReleaseIds },
}));
vi.mock("@/server/repositories/trackRepository", () => ({
  trackRepository: {
    listTrackIdsByFriendAndReleaseIds: repos.listTrackIdsByFriendAndReleaseIds,
    deleteTracksByFriendAndReleaseIds: repos.deleteTracksByFriendAndReleaseIds,
  },
}));
vi.mock("@/server/repositories/albumRepository", () => ({
  albumRepository: { deleteAlbumsByFriendAndReleaseIds: repos.deleteAlbumsByFriendAndReleaseIds },
}));

import { cleanupDiscogsReleases } from "../discogsCleanupService";

describe("cleanupDiscogsReleases", () => {
  beforeEach(() => vi.clearAllMocks());

  it("deletes the albums and tracks of releases that left the collection", async () => {
    expect(await cleanupDiscogsReleases("dj", ["1"])).toEqual({
      friendId: 6,
      deletedTrackIds: ["1-A1"],
      deletedTracksCount: 2,
      deletedAlbumsCount: 1,
      deletedFromSearchTracks: 0,
      deletedFromSearchAlbums: 0,
      keptReleaseIds: [],
    });
    expect(repos.deleteTracksByFriendAndReleaseIds).toHaveBeenCalledWith(6, ["1"]);
  });

  it("never deletes a wanted or passed album, its tracks or its file (#1384)", async () => {
    repos.listNotOwnedReleaseIds.mockResolvedValueOnce(["2", "3"]);
    const result = await cleanupDiscogsReleases("dj", ["1", "2", "3"]);
    expect(result.keptReleaseIds).toEqual(["2", "3"]);
    expect(repos.listTrackIdsByFriendAndReleaseIds).toHaveBeenCalledWith(6, ["1"]);
    expect(repos.deleteAlbumsByFriendAndReleaseIds).toHaveBeenCalledWith(6, ["1"]);
    expect(repos.deleteTracksByFriendAndReleaseIds).toHaveBeenCalledWith(6, ["1"]);
  });

  it("deletes nothing when every release is wanted or passed", async () => {
    repos.listNotOwnedReleaseIds.mockResolvedValueOnce(["2"]);
    expect(await cleanupDiscogsReleases("dj", ["2"])).toMatchObject({
      friendId: 6,
      deletedAlbumsCount: 0,
      keptReleaseIds: ["2"],
    });
    expect(repos.deleteAlbumsByFriendAndReleaseIds).not.toHaveBeenCalled();
    expect(repos.deleteTracksByFriendAndReleaseIds).not.toHaveBeenCalled();
  });

  it("does nothing without releases or an unknown library", async () => {
    expect((await cleanupDiscogsReleases("dj", [])).friendId).toBeNull();
    repos.findIdByUsername.mockResolvedValueOnce(null);
    expect((await cleanupDiscogsReleases("dj", ["1"])).friendId).toBeNull();
    expect(repos.listNotOwnedReleaseIds).not.toHaveBeenCalled();
  });
});
