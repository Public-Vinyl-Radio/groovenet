import { NextResponse } from "next/server";
import { artistContextBackfillRunSchema } from "@groovenet/contracts";
import { artistContextBackfillService } from "@/server/services/artistContextBackfillService";

export const runtime = "nodejs";

/** Progress for one open-data backfill (#1333). */
export async function GET(_request: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const run = await artistContextBackfillService.getRun((await params).runId);
    if (!run) {
      return NextResponse.json({ error: "Backfill run not found or expired" }, { status: 404 });
    }
    return NextResponse.json(artistContextBackfillRunSchema.parse(run));
  } catch (error) {
    console.error("Error reading open-data backfill run:", error);
    return NextResponse.json({ error: "Failed to read backfill run" }, { status: 500 });
  }
}
