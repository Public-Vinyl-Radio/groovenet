import { NextRequest, NextResponse } from "next/server";
import { exploreWantRequestSchema, wantlistAddResponseSchema } from "@groovenet/contracts";
import { sourceFor } from "@/server/services/explorationService";
import { wantReleaseFor } from "@/server/services/exploreGenreService";
import { addToWantlist } from "@/server/services/wantlistWriteService";
import { exploreGenreRoute } from "../exploreRoute";

export const runtime = "nodejs";

/**
 * POST /api/explore/want — Want on an Explore pick (#1438): its release, else
 * its master's main release (one cached master read), goes on the owner's
 * Discogs wantlist through `addToWantlist`, which logs `wanted` under the
 * pick's topic (#1437). Same answers as `POST /api/wantlist`.
 */
export async function POST(request: NextRequest) {
  return exploreGenreRoute(
    request,
    { schema: exploreWantRequestSchema, input: () => request.json() },
    async (user, body) => {
      const releaseId = await wantReleaseFor(body);
      const result = await addToWantlist(String(releaseId), {
        topic: body.topic,
        source: sourceFor(undefined, request, "genre_explore"),
        profileId: user.id,
      });
      switch (result.kind) {
        case "ok":
          return wantlistAddResponseSchema.parse(result.response);
        case "owned":
          return NextResponse.json(
            { error: "This record is already in your collection" },
            { status: 409 },
          );
        case "not_configured":
          return NextResponse.json(
            { error: "The server has no Discogs token or account" },
            { status: 409 },
          );
        case "discogs_error":
          return NextResponse.json(
            { error: `Discogs: ${result.message}` },
            { status: result.status === 404 ? 404 : 502 },
          );
      }
    },
  );
}
