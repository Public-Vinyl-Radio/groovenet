import { NextResponse } from "next/server";
import { providerProgressSchema } from "@groovenet/contracts";
import { providerJobService } from "@/server/services/providerJobService";
import { redisJobService } from "@/server/services/redisJobService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Progress on a claimed job (#1677). Also renews its lease. */
export async function POST(req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const parsed = providerProgressSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return NextResponse.json(
      { error: `Invalid progress: ${first.path.join(".") || "body"} ${first.message}` },
      { status: 400 },
    );
  }
  try {
    if (!(await providerJobService.get(jobId))) {
      return NextResponse.json({ error: "No such job" }, { status: 404 });
    }
    const lease = await providerJobService.renew(jobId);
    if (!lease) {
      return NextResponse.json(
        { error: "The job is no longer leased to this provider" },
        { status: 409 },
      );
    }
    const { progress, stage, log } = parsed.data;
    await redisJobService.updateJob(
      jobId,
      { status: "processing", progress: Math.round(progress), ...(stage ? { stage } : {}) },
      { logs: log },
    );
    return NextResponse.json({ lease_expires_at: new Date(lease.expiresAt).toISOString() });
  } catch (error) {
    console.error("Failed to record provider progress:", error);
    return NextResponse.json({ error: "Failed to record progress" }, { status: 500 });
  }
}
