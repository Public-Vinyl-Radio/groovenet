import { NextRequest, NextResponse } from "next/server";
import { albumYourCopyQuerySchema, albumYourCopySchema } from "@groovenet/contracts";
import { resolveViewer } from "@/server/auth/viewer";
import { getAlbumYourCopy } from "@/server/services/albumYourCopyService";

export const runtime = "nodejs";

/**
 * GET /api/albums/{releaseId}/your-copy?friend_id=X — "Your copy" (#1332):
 * when the record was added, a summary of its spins, its care and the
 * playlists its tracks are in. Playlists follow the requesting profile
 * (#1284): another profile's private playlist is left out, not flagged.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    const { releaseId } = await params;
    const query = albumYourCopyQuerySchema.safeParse({
      friend_id: request.nextUrl.searchParams.get("friend_id") ?? undefined,
    });
    if (!query.success) {
      return NextResponse.json({ error: "friend_id must be a positive integer" }, { status: 400 });
    }
    const viewer = await resolveViewer(request);
    const result = await getAlbumYourCopy(releaseId, query.data.friend_id, viewer.id);
    if (!result) return NextResponse.json({ error: "Album not found" }, { status: 404 });
    return NextResponse.json(albumYourCopySchema.parse(result));
  } catch (error) {
    console.error("[Album Your Copy API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
