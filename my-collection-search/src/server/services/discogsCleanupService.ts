import { friendRepository } from "@/server/repositories/friendRepository";
import { trackRepository } from "@/server/repositories/trackRepository";
import { albumRepository } from "@/server/repositories/albumRepository";
import { albumOwnershipRepository } from "@/server/repositories/albumOwnershipRepository";

type CleanupResult = {
  friendId: number | null;
  deletedTrackIds: string[];
  deletedTracksCount: number;
  deletedAlbumsCount: number;
  deletedFromSearchTracks: number;
  deletedFromSearchAlbums: number;
  /**
   * Releases asked for but kept because their album is wanted or passed
   * (#1384). The caller must keep their saved release files too.
   */
  keptReleaseIds: string[];
};

const nothing = (friendId: number | null): CleanupResult => ({
  friendId,
  deletedTrackIds: [],
  deletedTracksCount: 0,
  deletedAlbumsCount: 0,
  deletedFromSearchTracks: 0,
  deletedFromSearchAlbums: 0,
  keptReleaseIds: [],
});

/**
 * Delete releases that left the Discogs collection: their albums and tracks.
 * Only collection albums (`owned`) are ever deleted. A wanted or passed album
 * is not in the collection by definition, so "not in the collection" says
 * nothing about it: it is skipped and reported in `keptReleaseIds` (#1384).
 */
export async function cleanupDiscogsReleases(
  username: string,
  releaseIds: string[],
): Promise<CleanupResult> {
  if (releaseIds.length === 0) return nothing(null);

  const friendId = await friendRepository.findIdByUsername(username);
  if (!friendId) return nothing(null);

  const keptReleaseIds = await albumOwnershipRepository.listNotOwnedReleaseIds(
    friendId,
    releaseIds,
  );
  const kept = new Set(keptReleaseIds);
  const toDelete = releaseIds.filter((id) => !kept.has(id));
  if (toDelete.length === 0) return { ...nothing(friendId), keptReleaseIds };

  const deletedTrackIds = await trackRepository.listTrackIdsByFriendAndReleaseIds(
    friendId,
    toDelete,
  );
  const deletedAlbumsCount = await albumRepository.deleteAlbumsByFriendAndReleaseIds(
    friendId,
    toDelete,
  );
  const deletedTracksCount = await trackRepository.deleteTracksByFriendAndReleaseIds(
    friendId,
    toDelete,
  );

  return {
    friendId,
    deletedTrackIds,
    deletedTracksCount,
    deletedAlbumsCount,
    deletedFromSearchTracks: 0,
    deletedFromSearchAlbums: 0,
    keptReleaseIds,
  };
}
