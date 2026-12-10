import { NextRequest, NextResponse } from "next/server";
import {
  wantlistRemoveParamsSchema,
  wantlistRemoveQuerySchema,
  wantlistRemoveResponseSchema,
} from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { sourceFor } from "@/server/services/explorationService";
import { removeFromWantlist } from "@/server/services/wantlistWriteService";

export const runtime = "nodejs";

/**
 * DELETE /api/wantlist/{releaseId} — take a release off the owner's Discogs
 * wantlist and mark its album passed now (#1416). Owner profile only. Removing
 * a release that is not on the list is a 200 `unchanged`, not an error; 502
 * when Discogs refused it (nothing changed here). Logged as `unwanted` in the
 * exploration log (#1437), with the optional `?topic=&source=`.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    const user = await getCurrentUser(request);
    if (!user?.is_owner) {
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    }
    const parsed = wantlistRemoveParamsSchema.safeParse(await params);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    }
    const query = wantlistRemoveQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!query.success) {
      return NextResponse.json({ error: query.error.issues[0].message }, { status: 400 });
    }
    const result = await removeFromWantlist(parsed.data.releaseId, {
      topic: query.data.topic,
      source: sourceFor(query.data.source, request, "album_page"),
      profileId: user.id,
    });
    switch (result.kind) {
      case "ok":
        return NextResponse.json(wantlistRemoveResponseSchema.parse(result.response));
      case "not_configured":
        return NextResponse.json(
          { error: "The server has no Discogs token or account" },
          { status: 409 },
        );
      case "discogs_error":
        return NextResponse.json({ error: `Discogs: ${result.message}` }, { status: 502 });
    }
  } catch (error) {
    console.error("[Wantlist API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
