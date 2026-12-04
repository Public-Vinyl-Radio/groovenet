import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { getAlbumExtractedFacts } from "@/services/internalApi/albums";

/** The album page's local-model facts (#1334). They change only on a backfill or an edit. */
export function useAlbumExtractedFactsQuery(releaseId: string, friendId: number) {
  return useQuery({
    queryKey: queryKeys.albumExtractedFacts(releaseId, friendId),
    queryFn: () => getAlbumExtractedFacts(releaseId, friendId),
    enabled: !!releaseId && !!friendId,
    staleTime: 5 * 60_000,
  });
}
