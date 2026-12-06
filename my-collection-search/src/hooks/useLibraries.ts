"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { lookupDiscogsUser } from "@/services/internalApi/discogs";
import {
  fetchLibraries,
  updateLibrarySettings,
  type LibrariesListResponse,
} from "@/services/internalApi/friends";

type LibrarySettingsChange = {
  friendId: number;
  importWantlist?: boolean;
  trackMarket?: boolean;
  bandcampLookup?: boolean;
};

/** Settings → Libraries: each library with its album count and last sync, your account first. */
export function useLibrariesQuery() {
  return useQuery({ queryKey: queryKeys.libraries(), queryFn: fetchLibraries });
}

/**
 * Turn a library's wantlist import (#1384) or Discogs price tracking (#1396)
 * on or off. Optimistic: the switch moves at once and goes back if the save fails.
 */
export function useUpdateLibrarySettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      friendId,
      importWantlist,
      trackMarket,
      bandcampLookup,
    }: LibrarySettingsChange) =>
      updateLibrarySettings(friendId, {
        ...(importWantlist !== undefined ? { import_wantlist: importWantlist } : {}),
        ...(trackMarket !== undefined ? { track_market: trackMarket } : {}),
        ...(bandcampLookup !== undefined ? { bandcamp_lookup: bandcampLookup } : {}),
      }),
    onMutate: async ({ friendId, importWantlist, trackMarket, bandcampLookup }) => {
      await qc.cancelQueries({ queryKey: queryKeys.libraries() });
      const previous = qc.getQueryData<LibrariesListResponse>(queryKeys.libraries());
      if (previous) {
        qc.setQueryData<LibrariesListResponse>(queryKeys.libraries(), {
          ...previous,
          results: previous.results.map((library) =>
            library.id === friendId
              ? {
                  ...library,
                  ...(importWantlist !== undefined ? { import_wantlist: importWantlist } : {}),
                  ...(trackMarket !== undefined ? { track_market: trackMarket } : {}),
                  ...(bandcampLookup !== undefined ? { bandcamp_lookup: bandcampLookup } : {}),
                }
              : library,
          ),
        });
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) qc.setQueryData(queryKeys.libraries(), context.previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.libraries() }),
  });
}

/**
 * Look up a Discogs username for the add-library modal. Runs only once a
 * username is submitted (null until then), never retries or refetches on its
 * own: every lookup is one Discogs request someone asked for.
 */
export function useDiscogsUserLookup(username: string | null) {
  return useQuery({
    queryKey: queryKeys.discogsUserLookup(username ?? ""),
    queryFn: () => lookupDiscogsUser(username as string),
    enabled: !!username,
    retry: false,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
