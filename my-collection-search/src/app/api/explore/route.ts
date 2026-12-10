import { NextRequest, NextResponse } from "next/server";
import { exploreBuildRequestSchema, exploreQuerySchema } from "@groovenet/contracts";
import { sourceFor } from "@/server/services/explorationService";
import { exploreNow, readExplore, startBuild } from "@/server/services/exploreGenreService";
import { exploreGenreRoute } from "./exploreRoute";

export const runtime = "nodejs";

/**
 * GET /api/explore?genre=|style= — Explore picks for a genre or a Discogs
 * style (#1438): the last built result, re-ranked against the library and the
 * exploration log now. Never fetches from Discogs; `state: "not_built"` when
 * nothing was built yet, and `building` while a build runs.
 */
export async function GET(request: NextRequest) {
  return exploreGenreRoute(
    request,
    {
      schema: exploreQuerySchema,
      input: async () => Object.fromEntries(request.nextUrl.searchParams),
    },
    (user, query) =>
      readExplore(
        { genre: query.genre, style: query.style },
        { profileId: user.id, limit: query.limit, offset: query.offset },
      ),
  );
}

/**
 * POST /api/explore — build the result. Without `wait` it answers 202 with the
 * current state at once and the build carries on (the genre page polls GET).
 * With `wait` (MCP, CLI) it builds only when there is no result or `refresh`
 * asks, then answers with a page and logs it as `shown`, with the calling
 * client as the source.
 */
export async function POST(request: NextRequest) {
  return exploreGenreRoute(
    request,
    { schema: exploreBuildRequestSchema, input: () => request.json() },
    async (user, body) => {
      const topic = { genre: body.genre, style: body.style };
      const read = { profileId: user.id, limit: body.limit, offset: body.offset };
      if (body.wait) {
        return exploreNow(topic, {
          ...read,
          refresh: body.refresh,
          requestCap: body.request_cap,
          source: sourceFor(undefined, request, "genre_explore"),
        });
      }
      const { done } = await startBuild(topic, {
        profileId: user.id,
        requestCap: body.request_cap,
      });
      done.catch((error) => console.error("[Explore API] Build failed:", error));
      return NextResponse.json(await readExplore(topic, read), { status: 202 });
    },
  );
}
