import { NextRequest } from "next/server";
import { discogsExploreQuerySchema } from "@groovenet/contracts";
import { getArtistDiscography, resolveArtistRef } from "@/server/services/discogsExploreService";
import { exploreOptions, exploreRoute } from "../../../exploreRouteUtils";

export const runtime = "nodejs";

/**
 * GET /api/discogs/artists/{id}/discography — an artist's Discogs discography
 * (#1418), marked owned / wanted / passed. `{id}` is a Discogs artist id or a
 * library artist slug. Cached; `refresh=true` asks Discogs again.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return exploreRoute(request, discogsExploreQuerySchema, async (query) =>
    getArtistDiscography(await resolveArtistRef(id), exploreOptions(query)),
  );
}
