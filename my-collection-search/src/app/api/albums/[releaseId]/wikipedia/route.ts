import { NextRequest, NextResponse } from "next/server";
import {
  albumContextQuerySchema,
  albumContextSchema,
  albumWikipediaUpdateSchema,
} from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { AlbumContextError, setAlbumWikipediaHidden } from "@/server/services/albumOpenDataService";

export const runtime = "nodejs";

/**
 * Hide or show the album's Wikipedia summary (#1371). One summary serves every
 * pressing in every library, so only the owner profile may change it; a hidden
 * summary stays hidden through re-fetches.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    if (!(await getCurrentUser(request))?.is_owner)
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    const query = albumContextQuerySchema.safeParse({
      friend_id: request.nextUrl.searchParams.get("friend_id") ?? undefined,
    });
    const body = albumWikipediaUpdateSchema.safeParse(await request.json());
    if (!query.success || !body.success)
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    const context = await setAlbumWikipediaHidden(
      (await params).releaseId,
      query.data.friend_id,
      body.data.hidden,
    );
    return NextResponse.json(albumContextSchema.parse(context));
  } catch (error) {
    if (error instanceof SyntaxError)
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    if (error instanceof AlbumContextError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[Album Wikipedia API] Error:", error);
    return NextResponse.json({ error: "Failed to update Wikipedia summary" }, { status: 500 });
  }
}
