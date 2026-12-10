"use client";

import React from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { ExplorePick, ExploreResponse } from "@groovenet/contracts";
import { queryKeys } from "@/lib/queryKeys";
import { pickEvent, shownEvents } from "@/lib/explore/events";
import { useLibrariesQuery } from "@/hooks/useLibraries";
import { useHousehold } from "@/providers/HouseholdProvider";
import {
  buildExplore,
  getExplore,
  logExploreEvents,
  wantExplorePick,
} from "@/services/internalApi/explore";

export const EXPLORE_PAGE_SIZE = 24;
/** How often a running build is re-read; each save after a unit shows up. */
export const EXPLORE_POLL_MS = 2000;

/**
 * Explore is the owner's (#1438): it spends the owner's Discogs token and logs
 * to the owner's exploration log. `null` while either answer is loading.
 */
export function useExploreAvailable(): boolean | null {
  const { data: household } = useHousehold();
  const libraries = useLibrariesQuery();
  if (!household || !libraries.data) return null;
  return Boolean(household.current?.is_owner) && Boolean(libraries.data.discogs_token_set);
}

export type ExploreAction = "want" | "not_interested" | "already_have";

/**
 * The Explore tab's data: pages of picks, polled while a build runs, built on
 * first open, each page logged as shown once, and the three actions. A pick
 * acted on leaves the list at once; the rest keep their order until the page
 * is opened again (the server re-ranks on every read).
 */
export function useExplore(genre: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: queryKeys.explore(genre),
    queryFn: ({ pageParam }) => getExplore(genre, { limit: EXPLORE_PAGE_SIZE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last: ExploreResponse) =>
      last.has_more ? last.offset + last.picks.length : undefined,
    enabled,
    refetchInterval: (q) => (q.state.data?.pages[0]?.building ? EXPLORE_POLL_MS : false),
  });

  const first = query.data?.pages[0];
  const topic = first?.topic ?? genre;
  const build = useMutation({
    mutationFn: (refresh: boolean) => buildExplore(genre, { refresh, limit: EXPLORE_PAGE_SIZE }),
    onSuccess: (response) => {
      queryClient.setQueryData(queryKeys.explore(genre), {
        pages: [response],
        pageParams: [0],
      });
    },
  });

  // Built on first open: nothing is fetched from Discogs until the tab is chosen.
  const started = React.useRef(false);
  React.useEffect(() => {
    if (first?.state === "not_built" && !first.building && !started.current) {
      started.current = true;
      build.mutate(false);
    }
  }, [first, build]);

  const [hidden, setHidden] = React.useState<ReadonlySet<string>>(new Set());
  const picks = React.useMemo(() => {
    const seen = new Set<string>();
    const out: ExplorePick[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const p of page.picks) {
        if (seen.has(p.subject) || hidden.has(p.subject)) continue;
        seen.add(p.subject);
        out.push(p);
      }
    }
    return out;
  }, [query.data, hidden]);

  // Each page is logged as shown once, when its build has settled.
  const logged = React.useRef(new Set<string>());
  React.useEffect(() => {
    for (const page of query.data?.pages ?? []) {
      if (page.state !== "ready" || page.building) continue;
      const key = `${page.build?.built_at ?? ""}:${page.offset}`;
      if (logged.current.has(key) || page.picks.length === 0) continue;
      logged.current.add(key);
      void logExploreEvents(shownEvents(page.topic, page.picks)).catch(() => {
        logged.current.delete(key);
      });
    }
  }, [query.data]);

  const act = React.useCallback(
    async (action: ExploreAction, pick: ExplorePick) => {
      if (action === "want") await wantExplorePick(topic, pick);
      else await logExploreEvents([pickEvent(action, topic, pick)]);
      setHidden((prev) => new Set(prev).add(pick.subject));
    },
    [topic],
  );

  return {
    query,
    first,
    picks,
    building: first?.building ?? null,
    refresh: () => build.mutate(true),
    refreshing: build.isPending,
    buildError: build.error,
    act,
  };
}
