import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { NextResponse } from "next/server";
import { providerAppleMusicAlbumMatchBodySchema } from "@/api-contract/schemas";
import { appleMusicAlbumService } from "@/server/services/appleMusicAlbumService";

/** Find the album on Apple Music once and match its tracks by position and title (#1390). */
async function handlePost(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = providerAppleMusicAlbumMatchBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  try {
    return NextResponse.json(await appleMusicAlbumService.match(parsed.data));
  } catch (error) {
    console.error("Error matching Apple Music album:", error);
    return NextResponse.json({ error: "Failed to match Apple Music album" }, { status: 500 });
  }
}

export const POST = withRateLimit(RATE_LIMIT_POLICIES.paidApi, handlePost);
