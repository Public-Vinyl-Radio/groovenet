import { NextRequest, NextResponse } from "next/server";
import {
  albumMarketQuerySchema,
  albumMarketRefreshResponseSchema,
  albumMarketSchema,
} from "@groovenet/contracts";
import {
  getAlbumMarket,
  refreshResponse,
  requestMarketRefresh,
} from "@/server/services/albumMarketService";

export const runtime = "nodejs";

function parseFriendId(request: NextRequest) {
  return albumMarketQuerySchema.safeParse({
    friend_id: request.nextUrl.searchParams.get("friend_id") ?? undefined,
  });
}

/**
 * GET /api/albums/{releaseId}/market?friend_id=X — "Where to buy" (#1396): the
 * last Discogs marketplace refresh for a wanted album. Reads stored data only;
 * it never calls Discogs. `enabled: false` when the library doesn't track prices.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    const { releaseId } = await params;
    const query = parseFriendId(request);
    if (!query.success) {
      return NextResponse.json({ error: "friend_id must be a positive integer" }, { status: 400 });
    }
    const result = await getAlbumMarket(releaseId, query.data.friend_id);
    if (!result) return NextResponse.json({ error: "Album not found" }, { status: 404 });
    return NextResponse.json(albumMarketSchema.parse(result));
  } catch (error) {
    console.error("[Album Market API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/albums/{releaseId}/market?friend_id=X — refresh now. Returns 202 at
 * once; the refresh runs in the background and GET shows `refreshing` until it
 * ends. 409 when the album isn't wanted, the library doesn't track prices, or
 * the server has no Discogs token.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    const { releaseId } = await params;
    const query = parseFriendId(request);
    if (!query.success) {
      return NextResponse.json({ error: "friend_id must be a positive integer" }, { status: 400 });
    }
    const result = await requestMarketRefresh(releaseId, query.data.friend_id);
    const body = refreshResponse(result);
    if (body)
      return NextResponse.json(albumMarketRefreshResponseSchema.parse(body), { status: 202 });
    switch (result.kind) {
      case "not_found":
        return NextResponse.json({ error: "Album not found" }, { status: 404 });
      case "not_wanted":
        return NextResponse.json({ error: "Only wanted albums have prices" }, { status: 409 });
      case "disabled":
        return NextResponse.json(
          { error: "Price tracking is off for this library" },
          { status: 409 },
        );
      default:
        return NextResponse.json({ error: "The server has no Discogs token" }, { status: 409 });
    }
  } catch (error) {
    console.error("[Album Market API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
