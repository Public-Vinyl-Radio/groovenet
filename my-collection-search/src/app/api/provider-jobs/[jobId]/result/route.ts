import { NextResponse } from "next/server";
import { providerResultService } from "@/server/services/providerResultService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A provider's result for a claimed job (#1677). A completed fetch has its files
 * validated and attached here; the app records the outcome, so the provider does not
 * call `/api/jobs/{id}/outcome`.
 */
export async function POST(req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  try {
    const outcome = await providerResultService.record(jobId, body, req);
    return outcome.ok
      ? NextResponse.json(outcome.response)
      : NextResponse.json({ error: outcome.error }, { status: outcome.status });
  } catch (error) {
    console.error("Failed to record a provider result:", error);
    return NextResponse.json({ error: "Failed to record result" }, { status: 500 });
  }
}
