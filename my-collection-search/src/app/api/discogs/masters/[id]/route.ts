import { NextRequest, NextResponse } from "next/server";
import { discogsMasterParamsSchema, discogsMasterQuerySchema } from "@groovenet/contracts";
import { getMasterDetail } from "@/server/services/discogsExploreService";
import { exploreRoute } from "../../exploreRouteUtils";

export const runtime = "nodejs";

/**
 * GET /api/discogs/masters/{id} — a Discogs master (#1418): styles, genres,
 * tracklist, year, community counts, and with `include_versions=true` its
 * vinyl pressings, each marked owned / wanted / passed.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const parsed = discogsMasterParamsSchema.safeParse(await params);
  if (!parsed.success) {
    return NextResponse.json({ error: "Master id must be digits" }, { status: 400 });
  }
  return exploreRoute(request, discogsMasterQuerySchema, (query) =>
    getMasterDetail(Number(parsed.data.id), {
      refresh: query.refresh,
      includeVersions: query.include_versions,
    }),
  );
}
