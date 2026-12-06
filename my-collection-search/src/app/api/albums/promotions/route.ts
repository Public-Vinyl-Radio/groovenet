import { NextRequest, NextResponse } from "next/server";
import {
  albumPromotionListQuerySchema,
  albumPromotionListResponseSchema,
} from "@groovenet/contracts";
import { albumPromotionService } from "@/server/services/albumPromotionService";

export const runtime = "nodejs";

/**
 * GET /api/albums/promotions?friend_id=&release_id=&status= — wanted albums
 * whose other pressing was bought (#1387). Pending by default, and only while
 * the wanted album is still wanted and the owned one still owned.
 */
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const query = albumPromotionListQuerySchema.safeParse({
      friend_id: params.get("friend_id") ?? undefined,
      release_id: params.get("release_id") ?? undefined,
      status: params.get("status") ?? undefined,
    });
    if (!query.success) {
      return NextResponse.json(
        { error: "Invalid friend_id, release_id or status" },
        { status: 400 },
      );
    }
    const promotions = await albumPromotionService.list(query.data);
    return NextResponse.json(albumPromotionListResponseSchema.parse({ promotions }));
  } catch (error) {
    console.error("[Album Promotions API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
