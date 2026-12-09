import { NextRequest } from "next/server";
import { discogsSearchQuerySchema } from "@groovenet/contracts";
import { searchDiscogsMasters } from "@/server/services/discogsExploreService";
import { exploreOptions, exploreRoute } from "../exploreRouteUtils";

export const runtime = "nodejs";

/**
 * GET /api/discogs/search — Discogs masters by style and/or genre (#1418),
 * with an optional year range, country and sort, marked owned / wanted /
 * passed. Cached for 7 days by default.
 */
export async function GET(request: NextRequest) {
  return exploreRoute(request, discogsSearchQuerySchema, (query) =>
    searchDiscogsMasters(
      {
        style: query.style,
        genre: query.genre,
        year_from: query.year_from,
        year_to: query.year_to,
        country: query.country,
        sort: query.sort,
      },
      exploreOptions(query),
    ),
  );
}
