import { NextResponse } from "next/server";
import { albumAboutBackfillRequestSchema, albumAboutBackfillRunSchema } from "@groovenet/contracts";
import { albumAboutBackfillService } from "@/server/services/albumAboutBackfillService";

export const runtime = "nodejs";

/**
 * Start an "About this record" backfill (#1331): parse every saved Discogs
 * release into album facts, then fetch missing master years. Returns the totals
 * at once; poll `/api/albums/about/backfill/{runId}`.
 */
export async function POST(req: Request) {
  try {
    const text = await req.text();
    const parsed = albumAboutBackfillRequestSchema.safeParse(text ? JSON.parse(text) : {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid backfill request", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const run = await albumAboutBackfillService.start(parsed.data);
    return NextResponse.json(albumAboutBackfillRunSchema.parse(run), { status: 202 });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const err = error instanceof Error ? error : new Error(String(error));
    console.error("Error starting album about backfill:", err);
    return NextResponse.json({ error: err.message || "Failed to start backfill" }, { status: 500 });
  }
}
