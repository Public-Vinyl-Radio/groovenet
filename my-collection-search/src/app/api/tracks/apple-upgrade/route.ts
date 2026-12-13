import { NextResponse } from "next/server";
import { appleUpgradeTrackBodySchema } from "@/api-contract/appleUpgrade";
import { analytics } from "@/lib/analytics/server";
import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { AppleUpgradeError, appleUpgradeService } from "@/server/services/appleUpgradeService";

export const dynamic = "force-dynamic";

const STATUS = { not_found: 404, not_eligible: 409, in_progress: 409 } as const;

/** Queue the Apple Music version of one YouTube/SoundCloud file (#1053). */
async function handlePost(request: Request) {
  const parsed = appleUpgradeTrackBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "track_id and friend_id are required" }, { status: 400 });
  }
  try {
    const job_id = await appleUpgradeService.queueTrack(parsed.data);
    analytics.track(
      "apple_upgrade_queued",
      { track_id: parsed.data.track_id, track_count: 1, bulk: false },
      { request },
    );
    return NextResponse.json({ job_id }, { status: 202 });
  } catch (error) {
    if (error instanceof AppleUpgradeError) {
      return NextResponse.json({ error: error.message }, { status: STATUS[error.code] });
    }
    console.error("[POST /api/tracks/apple-upgrade]", error);
    return NextResponse.json({ error: "Failed to queue the upgrade" }, { status: 500 });
  }
}

export const POST = withRateLimit(RATE_LIMIT_POLICIES.downloadEnqueue, handlePost);
