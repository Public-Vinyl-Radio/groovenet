"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import {
  getAlbumOfTheDay,
  openAlbumOfTheDayPick,
  type AlbumOfTheDayOpenBody,
  type AlbumOfTheDayQuery,
} from "@/services/internalApi/albumOfTheDay";

/** The profile's album-of-the-day days (#1644). Played ✓ appears on a refetch, from play tracking. */
export function useAlbumOfTheDayQuery(
  params: AlbumOfTheDayQuery,
  options?: { enabled?: boolean; staleTime?: number },
) {
  const query = useQuery({
    queryKey: queryKeys.albumOfTheDay(params),
    queryFn: () => getAlbumOfTheDay(params),
    enabled: options?.enabled ?? true,
    staleTime: options?.staleTime ?? 30_000,
    // A page left open picks up a fingerprinted spin without a reload.
    refetchInterval: 5 * 60_000,
  });
  return { ...query, picks: query.data ?? null };
}

/**
 * Tells the server a card was opened, once per pick for the life of the page.
 * A failure is dropped: the open is only a signal and must never get in the way
 * of following the link to the album.
 */
export function useOpenAlbumOfTheDayPick() {
  const mutation = useMutation({
    mutationFn: (body: AlbumOfTheDayOpenBody) => openAlbumOfTheDayPick(body),
    onError: () => undefined,
  });
  return mutation.mutate;
}
