import { NextResponse } from "next/server";
import {
  albumContextBackfillRequestSchema,
  albumContextBackfillRunSchema,
} from "@groovenet/contracts";
import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { AlbumContextError } from "@/server/services/albumOpenDataService";
import { albumContextBackfillService } from "@/server/services/albumContextBackfillService";

export const runtime = "nodejs";

/**
 * Match albums to Wikidata and Wikipedia through their artists' discographies
 * (#1371). Refused with 409 while the open-data setting is off or another
 * open-data run holds the lease. Returns at once; poll
 * `/api/albums/context/backfill/{runId}`.
 */
export const POST = withRateLimit(RATE_LIMIT_POLICIES.discogsImport, async (req: Request) => {
  try {
    const text = await req.text();
    const parsed = albumContextBackfillRequestSchema.safeParse(text ? JSON.parse(text) : {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid backfill request", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const run = await albumContextBackfillService.start(parsed.data);
    return NextResponse.json(albumContextBackfillRunSchema.parse(run), { status: 202 });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const err = error instanceof Error ? error : new Error(String(error));
    if (!(error instanceof AlbumContextError))
      console.error("Error starting album open-data backfill:", err);
    return NextResponse.json(
      { error: err.message || "Failed to start backfill" },
      { status: error instanceof AlbumContextError ? error.status : 500 },
    );
  }
});
