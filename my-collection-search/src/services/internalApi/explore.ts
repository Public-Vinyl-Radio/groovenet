import type {
  ExplorationEventInput,
  ExploreResponse,
  WantlistAddResponse,
} from "@groovenet/contracts";
import { http } from "@/services/http";

/** The cached Explore result for a genre, re-ranked (#1438). Never fetches from Discogs. */
export async function getExplore(
  genre: string,
  page: { limit: number; offset: number },
): Promise<ExploreResponse> {
  const params = new URLSearchParams({
    genre,
    limit: String(page.limit),
    offset: String(page.offset),
  });
  return await http<ExploreResponse>(`/api/explore?${params}`);
}

/** Start a build (202 with the state so far); `refresh` rebuilds a built one. */
export async function buildExplore(
  genre: string,
  options: { refresh?: boolean; limit: number },
): Promise<ExploreResponse> {
  return await http<ExploreResponse>("/api/explore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      genre,
      limit: options.limit,
      ...(options.refresh ? { refresh: true } : {}),
    }),
  });
}

/** Want a pick: its release, else its master's main release, logged under `topic`. */
export async function wantExplorePick(
  topic: string,
  pick: { master_id: number | null; release_id: number | null },
): Promise<WantlistAddResponse> {
  return await http<WantlistAddResponse>("/api/explore/want", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      topic,
      ...(pick.release_id ? { release_id: pick.release_id } : { master_id: pick.master_id }),
    }),
  });
}

/** Log exploration events (#1437) from the genre page; the route's default source is genre_explore. */
export async function logExploreEvents(events: ExplorationEventInput[]): Promise<void> {
  if (events.length === 0) return;
  await http<{ logged: number }>("/api/explorations/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ events }),
  });
}
