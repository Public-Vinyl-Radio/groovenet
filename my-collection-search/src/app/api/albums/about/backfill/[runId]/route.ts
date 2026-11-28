import { NextResponse } from "next/server";
import { albumAboutBackfillRunSchema } from "@groovenet/contracts";
import { albumAboutBackfillService } from "@/server/services/albumAboutBackfillService";

export const runtime = "nodejs";

/** Progress for one "About this record" backfill (#1331). */
export async function GET(_request: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const { runId } = await params;
    const run = await albumAboutBackfillService.getRun(runId);
    if (!run) {
      return NextResponse.json({ error: "Backfill run not found or expired" }, { status: 404 });
    }
    return NextResponse.json(albumAboutBackfillRunSchema.parse(run));
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    console.error("Error reading album about backfill run:", err);
    return NextResponse.json(
      { error: err.message || "Failed to read backfill run" },
      { status: 500 },
    );
  }
}
