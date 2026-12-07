import { NextRequest, NextResponse } from "next/server";
import { wantlistRemoveParamsSchema, wantlistRemoveResponseSchema } from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { removeFromWantlist } from "@/server/services/wantlistWriteService";

export const runtime = "nodejs";

/**
 * DELETE /api/wantlist/{releaseId} — take a release off the owner's Discogs
 * wantlist and mark its album passed now (#1416). Owner profile only. Removing
 * a release that is not on the list is a 200 `unchanged`, not an error; 502
 * when Discogs refused it (nothing changed here).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ releaseId: string }> },
) {
  try {
    if (!(await getCurrentUser(request))?.is_owner) {
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    }
    const parsed = wantlistRemoveParamsSchema.safeParse(await params);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    }
    const result = await removeFromWantlist(parsed.data.releaseId);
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
