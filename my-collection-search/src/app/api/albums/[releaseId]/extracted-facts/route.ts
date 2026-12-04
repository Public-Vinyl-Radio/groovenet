import { NextRequest, NextResponse } from "next/server";
import { albumExtractedFactsQuerySchema, albumExtractedFactsSchema } from "@groovenet/contracts";
import {
  AlbumFactsError,
  albumExtractedFactsService,
} from "@/server/services/albumExtractedFactsService";

export const runtime = "nodejs";

/**
 * GET /api/albums/{releaseId}/extracted-facts?friend_id=X — facts a local model
 * extracted from this album's text (#1334), each with its source and passage.
 * Reads what the backfill stored; never calls a model.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    const query = albumExtractedFactsQuerySchema.safeParse({
      friend_id: request.nextUrl.searchParams.get("friend_id") ?? undefined,
    });
    if (!query.success)
      return NextResponse.json({ error: "friend_id must be a positive integer" }, { status: 400 });
    const facts = await albumExtractedFactsService.read(
      (await params).releaseId,
      query.data.friend_id,
    );
    return NextResponse.json(albumExtractedFactsSchema.parse(facts));
  } catch (error) {
    if (error instanceof AlbumFactsError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[Album extracted facts API] Error:", error);
    return NextResponse.json({ error: "Failed to load extracted facts" }, { status: 500 });
  }
}
