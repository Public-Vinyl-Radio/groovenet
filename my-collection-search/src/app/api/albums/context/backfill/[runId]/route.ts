import { NextResponse } from "next/server";
import { albumContextBackfillRunSchema } from "@groovenet/contracts";
import { albumContextBackfillService } from "@/server/services/albumContextBackfillService";

export const runtime = "nodejs";

/** Progress for one album open-data backfill (#1371). */
export async function GET(_request: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const run = await albumContextBackfillService.getRun((await params).runId);
    if (!run) {
      return NextResponse.json({ error: "Backfill run not found or expired" }, { status: 404 });
    }
    return NextResponse.json(albumContextBackfillRunSchema.parse(run));
  } catch (error) {
    console.error("Error reading album open-data backfill run:", error);
    return NextResponse.json({ error: "Failed to read backfill run" }, { status: 500 });
  }
}
