import { NextRequest, NextResponse } from "next/server";
import {
  albumExtractedFactsQuerySchema,
  albumExtractedFactsSchema,
  extractedFactUpdateSchema,
} from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import {
  AlbumFactsError,
  albumExtractedFactsService,
} from "@/server/services/albumExtractedFactsService";

export const runtime = "nodejs";

/**
 * Edit, reset or hide one extracted fact (#1334). One result serves every copy
 * of the release in every library, so only the owner profile may change it;
 * edits and hides survive re-extraction.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string; factId: string }> },
) {
  try {
    if (!(await getCurrentUser(request))?.is_owner)
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    const { releaseId, factId } = await params;
    const query = albumExtractedFactsQuerySchema.safeParse({
      friend_id: request.nextUrl.searchParams.get("friend_id") ?? undefined,
    });
    const body = extractedFactUpdateSchema.safeParse(await request.json());
    const id = Number(factId);
    if (!query.success || !body.success || !Number.isInteger(id) || id < 1)
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    const facts = await albumExtractedFactsService.update(
      releaseId,
      query.data.friend_id,
      id,
      body.data,
    );
    return NextResponse.json(albumExtractedFactsSchema.parse(facts));
  } catch (error) {
    if (error instanceof SyntaxError)
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    if (error instanceof AlbumFactsError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[Album extracted fact API] Error:", error);
    return NextResponse.json({ error: "Failed to update the fact" }, { status: 500 });
  }
}
