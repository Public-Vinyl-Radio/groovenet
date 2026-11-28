import { NextRequest, NextResponse } from "next/server";
import { albumAboutQuerySchema, albumAboutSchema } from "@groovenet/contracts";
import { getAlbumAbout } from "@/server/services/albumAboutService";

export const runtime = "nodejs";

/**
 * GET /api/albums/{releaseId}/about?friend_id=X — "About this record" (#1331):
 * credits, original year vs. this pressing, cleaned notes and companies, read
 * from the facts stored at import. Never reads a file or calls Discogs.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    const { releaseId } = await params;
    const query = albumAboutQuerySchema.safeParse({
      friend_id: request.nextUrl.searchParams.get("friend_id") ?? undefined,
    });
    if (!query.success) {
      return NextResponse.json({ error: "friend_id must be a positive integer" }, { status: 400 });
    }
    const about = await getAlbumAbout(releaseId, query.data.friend_id);
    if (!about) return NextResponse.json({ error: "Album not found" }, { status: 404 });
    return NextResponse.json(albumAboutSchema.parse(about));
  } catch (error) {
    console.error("[Album About API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
