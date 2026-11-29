import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { ArtistProfileError } from "@/server/services/artistProfileService";
import { NextResponse } from "next/server";
import {
  artistAboutBackfillRequestSchema,
  artistAboutBackfillRunSchema,
} from "@groovenet/contracts";
import { artistAboutBackfillService } from "@/server/services/artistAboutBackfillService";

export const runtime = "nodejs";

/**
 * Explicitly fetch missing artist profiles and local images (#1066).
 * Returns at once; poll `/api/artists/about/backfill/{runId}`.
 */
export const POST = withRateLimit(RATE_LIMIT_POLICIES.discogsImport, async (req: Request) => {
  try {
    const text = await req.text();
    const parsed = artistAboutBackfillRequestSchema.safeParse(text ? JSON.parse(text) : {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid backfill request", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const run = await artistAboutBackfillService.start(parsed.data);
    return NextResponse.json(artistAboutBackfillRunSchema.parse(run), { status: 202 });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const err = error instanceof Error ? error : new Error(String(error));
    console.error("Error starting artist about backfill:", err);
    return NextResponse.json(
      { error: err.message || "Failed to start backfill" },
      { status: error instanceof ArtistProfileError ? error.status : 500 },
    );
  }
});
