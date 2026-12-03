import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { getAlbumContext } from "@/services/internalApi/albums";

/** The album page's open-data context (#1371). It changes only on a backfill or a hide. */
export function useAlbumContextQuery(releaseId: string, friendId: number) {
  return useQuery({
    queryKey: queryKeys.albumContext(releaseId, friendId),
    queryFn: () => getAlbumContext(releaseId, friendId),
    enabled: !!releaseId && !!friendId,
    staleTime: 5 * 60_000,
  });
}
