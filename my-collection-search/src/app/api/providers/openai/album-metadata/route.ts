import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { NextResponse } from "next/server";
import { providerAlbumMetadataBodySchema } from "@/api-contract/schemas";
import { generateAlbumMetadata } from "@/server/services/albumMetadataAiService";
import { TrackMetadataError } from "@/server/services/trackMetadataAiService";

/** One AI call per album (#1390): per-track suggestions for the whole tracklist. */
async function handlePost(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = providerAlbumMetadataBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  try {
    const result = await generateAlbumMetadata({
      friendId: parsed.data.friend_id,
      trackIds: parsed.data.track_ids,
      basePrompt: parsed.data.prompt,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof TrackMetadataError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error fetching album AI metadata:", error);
    return NextResponse.json({ error: "Failed to fetch AI metadata" }, { status: 500 });
  }
}

export const POST = withRateLimit(RATE_LIMIT_POLICIES.paidApi, handlePost);
