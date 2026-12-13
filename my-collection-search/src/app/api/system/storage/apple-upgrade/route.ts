import { NextResponse } from "next/server";
import { appleUpgradeBulkBodySchema } from "@/api-contract/appleUpgrade";
import { analytics } from "@/lib/analytics/server";
import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { appleUpgradeService } from "@/server/services/appleUpgradeService";

export const dynamic = "force-dynamic";

/** How many YouTube/SoundCloud files could be swapped for their Apple version (#1053). */
export async function GET() {
  try {
    return NextResponse.json(await appleUpgradeService.countCandidates());
  } catch (error) {
    console.error("[GET /api/system/storage/apple-upgrade]", error);
    return NextResponse.json({ error: "Failed to count upgrades" }, { status: 500 });
  }
}

/** Queue at most `limit` upgrade jobs: the count the owner confirmed, never more. */
async function handlePost(request: Request) {
  const parsed = appleUpgradeBulkBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "limit must be an integer from 1 to 10000" },
      { status: 400 },
    );
  }
  try {
    const result = await appleUpgradeService.queueAll(parsed.data.limit);
    analytics.track(
      "apple_upgrade_queued",
      { track_id: null, track_count: result.queued, bulk: true },
      { request },
    );
    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    console.error("[POST /api/system/storage/apple-upgrade]", error);
    return NextResponse.json({ error: "Failed to queue the upgrades" }, { status: 500 });
  }
}

export const POST = withRateLimit(RATE_LIMIT_POLICIES.downloadEnqueue, handlePost);
