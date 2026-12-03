import { NextRequest, NextResponse } from "next/server";
import { albumContextQuerySchema, albumContextSchema } from "@groovenet/contracts";
import { AlbumContextError, getAlbumContext } from "@/server/services/albumOpenDataService";

export const runtime = "nodejs";

/**
 * GET /api/albums/{releaseId}/context?friend_id=X — album context from open
 * sources (#1371), read from what the backfill stored. Never contacts an
 * outside site.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    const query = albumContextQuerySchema.safeParse({
      friend_id: request.nextUrl.searchParams.get("friend_id") ?? undefined,
    });
    if (!query.success) {
      return NextResponse.json({ error: "friend_id must be a positive integer" }, { status: 400 });
    }
    const context = await getAlbumContext((await params).releaseId, query.data.friend_id);
    return NextResponse.json(albumContextSchema.parse(context));
  } catch (error) {
    if (error instanceof AlbumContextError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[Album context API] Error:", error);
    return NextResponse.json({ error: "Failed to load album context" }, { status: 500 });
  }
}
