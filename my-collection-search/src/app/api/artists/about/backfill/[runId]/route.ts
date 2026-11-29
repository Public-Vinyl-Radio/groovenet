import { NextResponse } from "next/server";
import { artistAboutBackfillRunSchema } from "@groovenet/contracts";
import { artistAboutBackfillService } from "@/server/services/artistAboutBackfillService";

export const runtime = "nodejs";

/** Progress for one artist profile backfill (#1066). */
export async function GET(_request: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const { runId } = await params;
    const run = await artistAboutBackfillService.getRun(runId);
    if (!run) {
      return NextResponse.json({ error: "Backfill run not found or expired" }, { status: 404 });
    }
    return NextResponse.json(artistAboutBackfillRunSchema.parse(run));
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    console.error("Error reading artist about backfill run:", err);
    return NextResponse.json(
      { error: err.message || "Failed to read backfill run" },
      { status: 500 },
    );
  }
}
