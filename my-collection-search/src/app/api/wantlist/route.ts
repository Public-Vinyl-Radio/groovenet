import { NextRequest, NextResponse } from "next/server";
import { wantlistAddRequestSchema, wantlistAddResponseSchema } from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { sourceFor } from "@/server/services/explorationService";
import { addToWantlist } from "@/server/services/wantlistWriteService";

export const runtime = "nodejs";

/**
 * POST /api/wantlist — put a release on the owner's Discogs wantlist and make
 * it a wanted album now (#1416). Owner profile only: it changes the owner's
 * real Discogs account. 200 once Discogs has the want, with `outcome:
 * "not_imported"` and the reason when the release could not be ingested yet;
 * 409 for a record already in the collection or a server without a Discogs
 * token; 502 when Discogs refused it (nothing changed here).
 *
 * The add is logged as `wanted` in the profile's exploration log (#1437) with
 * the optional `topic` and `source` (default: the calling client, cli or mcp,
 * else album_page); a topic is also added to the want's notes.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user?.is_owner) {
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    }
    const body = wantlistAddRequestSchema.safeParse(await request.json());
    if (!body.success) {
      return NextResponse.json({ error: body.error.issues[0].message }, { status: 400 });
    }
    const result = await addToWantlist(body.data.release_id, {
      notes: body.data.notes,
      topic: body.data.topic,
      source: sourceFor(body.data.source, request, "album_page"),
      profileId: user.id,
    });
    switch (result.kind) {
      case "ok":
        return NextResponse.json(wantlistAddResponseSchema.parse(result.response));
      case "owned":
        return NextResponse.json(
          { error: "This record is already in your collection" },
          { status: 409 },
        );
      case "not_configured":
        return NextResponse.json(
          { error: "The server has no Discogs token or account" },
          { status: 409 },
        );
      case "discogs_error":
        return NextResponse.json(
          { error: `Discogs: ${result.message}` },
          { status: result.status === 404 ? 404 : 502 },
        );
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    console.error("[Wantlist API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
