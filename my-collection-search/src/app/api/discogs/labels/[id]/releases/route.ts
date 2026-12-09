import { NextRequest } from "next/server";
import { discogsExploreQuerySchema } from "@groovenet/contracts";
import { getLabelReleases, resolveLabelRef } from "@/server/services/discogsExploreService";
import { exploreOptions, exploreRoute } from "../../../exploreRouteUtils";

export const runtime = "nodejs";

/**
 * GET /api/discogs/labels/{id}/releases — a label's Discogs catalogue (#1418),
 * grouped to masters where known and marked owned / wanted / passed. `{id}` is
 * a Discogs label id or a label name or slug from the owner's library.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return exploreRoute(request, discogsExploreQuerySchema, async (query) =>
    getLabelReleases(await resolveLabelRef(id, null), exploreOptions(query)),
  );
}
