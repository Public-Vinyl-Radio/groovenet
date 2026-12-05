import { NextResponse } from "next/server";
import { albumFactsBackfillRequestSchema, albumFactsBackfillRunSchema } from "@groovenet/contracts";
import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { AlbumFactsError } from "@/server/services/albumExtractedFactsService";
import { albumFactsBackfillService } from "@/server/services/albumFactsBackfillService";

export const runtime = "nodejs";

/**
 * Extract album facts with the local model (#1334). Refused with 409 while the
 * setting is off, Ollama is not configured or reachable, or another run holds
 * the lease. Returns at once; poll `/api/albums/extracted-facts/backfill/{runId}`.
 */
export const POST = withRateLimit(RATE_LIMIT_POLICIES.discogsImport, async (req: Request) => {
  try {
    const text = await req.text();
    const parsed = albumFactsBackfillRequestSchema.safeParse(text ? JSON.parse(text) : {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid backfill request", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const run = await albumFactsBackfillService.start(parsed.data);
    return NextResponse.json(albumFactsBackfillRunSchema.parse(run), { status: 202 });
  } catch (error) {
    if (error instanceof SyntaxError)
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    const err = error instanceof Error ? error : new Error(String(error));
    if (!(error instanceof AlbumFactsError))
      console.error("Error starting album fact extraction:", err);
    return NextResponse.json(
      { error: err.message || "Failed to start backfill" },
      { status: error instanceof AlbumFactsError ? error.status : 500 },
    );
  }
});
