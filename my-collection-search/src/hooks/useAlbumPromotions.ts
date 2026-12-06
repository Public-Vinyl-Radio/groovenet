import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AlbumPromotionPairOverride } from "@groovenet/contracts";
import { queryKeys } from "@/lib/queryKeys";
import {
  getAlbumPromotion,
  keepAlbumPromotion,
  listAlbumPromotions,
  promoteAlbumPromotion,
} from "@/services/internalApi/albums";

/**
 * Wanted albums bought as another pressing (#1387): the pending promotions for
 * a library (Albums) or one album (its page). Changes only after an import or a
 * decision, so it is not polled.
 */
export function useAlbumPromotionsQuery(friendId: number | null | undefined, releaseId?: string) {
  return useQuery({
    queryKey: queryKeys.albumPromotions(friendId ?? 0, releaseId),
    queryFn: () => listAlbumPromotions(friendId!, releaseId),
    enabled: !!friendId,
    staleTime: 60_000,
  });
}

/** One promotion with both tracklists, for the preview. */
export function useAlbumPromotionQuery(id: number | null) {
  return useQuery({
    queryKey: queryKeys.albumPromotion(id ?? 0),
    queryFn: () => getAlbumPromotion(id!),
    enabled: id !== null,
  });
}

/** After a decision: the notices, and every album and track view the move touched. */
function useInvalidateAfterDecision() {
  const queryClient = useQueryClient();
  return async (moved: boolean) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.albumPromotionsRoot() });
    if (!moved) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.albumsRoot() }),
      queryClient.invalidateQueries({ queryKey: ["album"] }),
      queryClient.invalidateQueries({ queryKey: ["tracks"] }),
    ]);
  };
}

export function usePromoteAlbum() {
  const invalidate = useInvalidateAfterDecision();
  return useMutation({
    mutationFn: ({ id, pairs }: { id: number; pairs: AlbumPromotionPairOverride[] }) =>
      promoteAlbumPromotion(id, pairs),
    onSuccess: () => invalidate(true),
  });
}

export function useKeepAlbumPromotion() {
  const invalidate = useInvalidateAfterDecision();
  return useMutation({
    mutationFn: (id: number) => keepAlbumPromotion(id),
    onSuccess: () => invalidate(false),
  });
}
