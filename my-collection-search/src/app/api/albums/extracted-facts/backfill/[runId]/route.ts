import { NextResponse } from "next/server";
import { albumFactsBackfillRunSchema } from "@groovenet/contracts";
import { albumFactsBackfillService } from "@/server/services/albumFactsBackfillService";

export const runtime = "nodejs";

/** Progress for one album fact extraction run (#1334). */
export async function GET(_request: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const run = await albumFactsBackfillService.getRun((await params).runId);
    if (!run)
      return NextResponse.json({ error: "Backfill run not found or expired" }, { status: 404 });
    return NextResponse.json(albumFactsBackfillRunSchema.parse(run));
  } catch (error) {
    console.error("Error reading album fact extraction run:", error);
    return NextResponse.json({ error: "Failed to read backfill run" }, { status: 500 });
  }
}
