import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { NextResponse } from "next/server";
import {
  emptyUsage,
  generateTrackMetadata,
  TrackMetadataError,
} from "@/server/services/trackMetadataAiService";

async function handlePost(req: Request) {
  try {
    const { prompt, friend_id, track_id } = await req.json();
    // What the call cost, so the per-album comparison (#1390) can be measured.
    const usage = emptyUsage();
    const result = await generateTrackMetadata({
      usage,
      prompt,
      friendId: typeof friend_id === "number" ? friend_id : undefined,
      trackId: typeof track_id === "string" && track_id ? track_id : undefined,
    });
    return NextResponse.json({ ...result, usage });
  } catch (error) {
    if (error instanceof TrackMetadataError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error fetching AI metadata:", error);
    return NextResponse.json({ error: "Failed to fetch AI metadata" }, { status: 500 });
  }
}

export const POST = withRateLimit(RATE_LIMIT_POLICIES.paidApi, handlePost);
