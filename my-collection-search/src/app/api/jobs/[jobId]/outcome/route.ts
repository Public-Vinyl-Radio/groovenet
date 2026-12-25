import { NextResponse } from "next/server";
import { reportJobOutcome } from "@/server/services/jobOutcomeService";

/**
 * Where `download-worker` says a download job has ended (#345), so its outcome
 * reaches analytics. The body is empty: the job's record in Redis, written by
 * the worker a moment earlier, is authoritative. Reporting twice is harmless —
 * only the first call is counted. Providers using the REST claim (#1677) have
 * the app record the outcome when their result arrives, and do not call this.
 */
export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  try {
    const { jobId } = await params;
    const outcome = await reportJobOutcome(jobId, request);
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    console.error("Error reporting job outcome:", err);
    return NextResponse.json(
      { error: err.message || "Failed to report job outcome" },
      { status: 500 },
    );
  }
}
