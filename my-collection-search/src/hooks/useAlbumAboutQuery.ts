import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { getAlbumAbout } from "@/services/internalApi/albums";

/** The album page's "About this record" section (#1331). Facts change only on import or backfill. */
export function useAlbumAboutQuery(releaseId: string, friendId: number) {
  return useQuery({
    queryKey: queryKeys.albumAbout(releaseId, friendId),
    queryFn: () => getAlbumAbout(releaseId, friendId),
    enabled: !!releaseId && !!friendId,
    staleTime: 5 * 60_000,
  });
}
