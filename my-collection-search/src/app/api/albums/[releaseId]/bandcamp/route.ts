import { NextRequest, NextResponse } from "next/server";
import {
  albumBandcampDecisionSchema,
  albumBandcampSchema,
  albumMarketQuerySchema,
  albumMarketRefreshResponseSchema,
} from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import {
  decideBandcampMatch,
  requestBandcampRefresh,
} from "@/server/services/albumBandcampService";

export const runtime = "nodejs";

const parseFriendId = (request: NextRequest) =>
  albumMarketQuerySchema.safeParse({
    friend_id: request.nextUrl.searchParams.get("friend_id") ?? undefined,
  });

const serverError = (error: unknown) => {
  console.error("[Album Bandcamp API] Error:", error);
  return NextResponse.json(
    { error: error instanceof Error ? error.message : "Unknown error" },
    { status: 500 },
  );
};

/**
 * POST /api/albums/{releaseId}/bandcamp?friend_id=X — look the album up on
 * Bandcamp now (#1397). Returns 202 at once; the lookup runs in the background
 * and the market GET shows `bandcamp.refreshing` until it ends. 409 when the
 * album isn't wanted or the library has the (unofficial, off by default)
 * lookup off.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    const query = parseFriendId(request);
    if (!query.success) {
      return NextResponse.json({ error: "friend_id must be a positive integer" }, { status: 400 });
    }
    const result = await requestBandcampRefresh((await params).releaseId, query.data.friend_id);
    switch (result.kind) {
      case "queued":
      case "already_running":
        return NextResponse.json(albumMarketRefreshResponseSchema.parse({ status: result.kind }), {
          status: 202,
        });
      case "not_found":
        return NextResponse.json({ error: "Album not found" }, { status: 404 });
      case "not_wanted":
        return NextResponse.json(
          { error: "Only wanted albums have a Bandcamp row" },
          { status: 409 },
        );
      case "disabled":
        return NextResponse.json(
          { error: "The Bandcamp lookup is off for this library" },
          { status: 409 },
        );
    }
  } catch (error) {
    return serverError(error);
  }
}

/**
 * PATCH /api/albums/{releaseId}/bandcamp?friend_id=X — the owner confirms or
 * rejects the match. Confirming keeps it through refreshes; rejecting puts its
 * URL on the album's rejected list for good. Owner profile only, like the other
 * calls that change what a household sees.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    if (!(await getCurrentUser(request))?.is_owner) {
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    }
    const query = parseFriendId(request);
    if (!query.success) {
      return NextResponse.json({ error: "friend_id must be a positive integer" }, { status: 400 });
    }
    const body = albumBandcampDecisionSchema.safeParse(await request.json());
    if (!body.success) {
      return NextResponse.json({ error: "decision must be confirm or reject" }, { status: 400 });
    }
    const result = await decideBandcampMatch(
      (await params).releaseId,
      query.data.friend_id,
      body.data.decision,
    );
    switch (result.kind) {
      case "ok":
        return NextResponse.json(albumBandcampSchema.parse(result.bandcamp));
      case "not_found":
        return NextResponse.json({ error: "Album not found" }, { status: 404 });
      case "not_wanted":
        return NextResponse.json(
          { error: "Only wanted albums have a Bandcamp row" },
          { status: 409 },
        );
      case "disabled":
        return NextResponse.json(
          { error: "The Bandcamp lookup is off for this library" },
          { status: 409 },
        );
      case "no_match":
        return NextResponse.json(
          { error: "There is no Bandcamp match to decide on" },
          { status: 409 },
        );
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    return serverError(error);
  }
}
