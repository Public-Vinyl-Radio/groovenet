import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { addToWantlist, removeFromWantlist } from "@/services/internalApi/wantlist";

/** What a wantlist write can change: album lists, the release's pages in every library, Home. */
function invalidateAlbums(queryClient: QueryClient, releaseIds: string[]) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.albumsRoot() });
  void queryClient.invalidateQueries({ queryKey: queryKeys.homeRoot() });
  for (const releaseId of releaseIds) {
    void queryClient.invalidateQueries({ queryKey: ["album", releaseId] });
  }
}

/** Add to the Discogs wantlist (#1416); `releaseIds` are the pages to read again afterwards. */
export function useAddToWantlist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ releaseId, notes }: { releaseId: string; notes?: string }) =>
      addToWantlist(releaseId, notes),
    onSettled: (_data, _error, { releaseId }) => invalidateAlbums(queryClient, [releaseId]),
  });
}

/** Remove from the Discogs wantlist (#1416): the album becomes passed. */
export function useRemoveFromWantlist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ releaseId }: { releaseId: string }) => removeFromWantlist(releaseId),
    onSettled: (_data, _error, { releaseId }) => invalidateAlbums(queryClient, [releaseId]),
  });
}

/**
 * "Want this pressing" in Where to buy: add the other pressing and, when asked,
 * take the current want off. The add goes first, so a failed add never leaves
 * the owner with neither.
 */
export function useWantOtherPressing() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      releaseId,
      currentReleaseId,
      removeCurrent,
    }: {
      releaseId: string;
      currentReleaseId: string;
      removeCurrent: boolean;
    }) => {
      const added = await addToWantlist(releaseId);
      if (removeCurrent) await removeFromWantlist(currentReleaseId);
      return added;
    },
    onSettled: (_data, _error, { releaseId, currentReleaseId }) =>
      invalidateAlbums(queryClient, [releaseId, currentReleaseId]),
  });
}
