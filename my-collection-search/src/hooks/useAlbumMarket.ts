import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { getAlbumMarket, refreshAlbumMarket } from "@/services/internalApi/albums";

/** How often the panel re-reads while a refresh runs. */
export const MARKET_POLL_MS = 3_000;

/**
 * The album page's "Where to buy" data (#1396). Stored numbers only: reading
 * never calls Discogs. While a refresh runs it polls until the run ends.
 */
export function useAlbumMarketQuery(releaseId: string, friendId: number, enabled = true) {
  return useQuery({
    queryKey: queryKeys.albumMarket(releaseId, friendId),
    queryFn: () => getAlbumMarket(releaseId, friendId),
    enabled: enabled && !!releaseId && !!friendId,
    staleTime: 60_000,
    refetchInterval: (query) => (query.state.data?.refreshing ? MARKET_POLL_MS : false),
  });
}

/** Refresh now: queues the run, then reads the panel again so it shows "Checking…". */
export function useRefreshAlbumMarket(releaseId: string, friendId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => refreshAlbumMarket(releaseId, friendId),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.albumMarket(releaseId, friendId) }),
  });
}
