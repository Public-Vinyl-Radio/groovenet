import type {
  AlbumOfTheDayOpenBody,
  AlbumOfTheDayOpenResponse,
  AlbumOfTheDayQuery,
  AlbumOfTheDayResponse,
} from "@groovenet/contracts";
import { http } from "@/services/http";

export type { AlbumOfTheDayOpenBody, AlbumOfTheDayOpenResponse, AlbumOfTheDayQuery };
export type { AlbumOfTheDayResponse };

/** The calling profile's album-of-the-day days, newest first (#1644). */
export async function getAlbumOfTheDay(
  params: AlbumOfTheDayQuery = {},
): Promise<AlbumOfTheDayResponse> {
  const query = new URLSearchParams();
  if (params.date) query.set("date", params.date);
  if (params.days) query.set("days", String(params.days));
  const suffix = query.size ? `?${query}` : "";
  return http<AlbumOfTheDayResponse>(`/api/albums/of-the-day${suffix}`, {
    method: "GET",
    cache: "no-store",
  });
}

/** Records that a pick's card was opened. The first open sticks. */
export async function openAlbumOfTheDayPick(
  body: AlbumOfTheDayOpenBody,
): Promise<AlbumOfTheDayOpenResponse> {
  return http<AlbumOfTheDayOpenResponse>("/api/albums/of-the-day/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
