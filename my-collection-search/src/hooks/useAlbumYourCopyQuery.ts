import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { getAlbumYourCopy } from "@/services/internalApi/albums";

/** The album page's "Your copy" section (#1332); spin and care mutations invalidate it. */
export function useAlbumYourCopyQuery(releaseId: string, friendId: number) {
  return useQuery({
    queryKey: queryKeys.albumYourCopy(releaseId, friendId),
    queryFn: () => getAlbumYourCopy(releaseId, friendId),
    enabled: !!releaseId && !!friendId,
    staleTime: 60_000,
  });
}
