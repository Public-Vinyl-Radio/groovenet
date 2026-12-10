import { NextRequest, NextResponse } from "next/server";
import { bandcampDiscographyQuerySchema } from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { getArtistBandcamp } from "@/server/services/artistBandcampService";
import { ExploreError } from "@/server/services/discogsExploreService";
import { sourceFor } from "@/server/services/explorationService";

export const runtime = "nodejs";

/**
 * GET /api/artists/{slug}/bandcamp — an artist's Bandcamp releases (#1430),
 * matched to the library and to the cached Discogs discography. `{slug}` is a
 * library artist slug, or a Discogs artist id for an artist outside the
 * library. The Bandcamp page comes only from the artist's Discogs links.
 * Owner profile only: it reads Bandcamp (paced, cached) and logs to the
 * exploration log (#1437). `no_link`, `disabled` and `unavailable` are
 * answers, not errors.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const user = await getCurrentUser(request);
    if (!user?.is_owner) {
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    }
    const parsed = bandcampDiscographyQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json(
        { error: `${issue.path.join(".")}: ${issue.message}` },
        { status: 400 },
      );
    }
    const { slug } = await params;
    return NextResponse.json(
      await getArtistBandcamp(slug, {
        refresh: parsed.data.refresh,
        topic: parsed.data.topic,
        profileId: user.id,
        // The CLI and MCP name themselves in X-Groovenet-Client; anything else is the web app.
        source: sourceFor(undefined, request, "genre_explore"),
      }),
    );
  } catch (error) {
    if (error instanceof ExploreError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("[Artist Bandcamp API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
