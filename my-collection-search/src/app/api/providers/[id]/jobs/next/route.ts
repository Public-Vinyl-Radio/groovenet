import { NextResponse } from "next/server";
import { PROVIDER_MAX_WAIT_SECONDS, providerIdSchema } from "@groovenet/contracts";
import { providerJobService } from "@/server/services/providerJobService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Claim the next job queued for a provider (#1677). The job is leased; report progress
 * before the lease runs out. Long-polls up to `wait` seconds (15 at most, so a colour
 * swap is never kept waiting) and answers 204 when nothing came.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!providerIdSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid provider id" }, { status: 400 });
  }
  const waitParam = new URL(req.url).searchParams.get("wait");
  const wait = waitParam === null ? PROVIDER_MAX_WAIT_SECONDS : Number(waitParam);
  if (!Number.isInteger(wait) || wait < 0 || wait > PROVIDER_MAX_WAIT_SECONDS) {
    return NextResponse.json(
      { error: `wait must be a whole number of seconds from 0 to ${PROVIDER_MAX_WAIT_SECONDS}` },
      { status: 400 },
    );
  }
  try {
    const job = await providerJobService.claim(id, wait);
    return job ? NextResponse.json(job) : new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error("Failed to claim a provider job:", error);
    return NextResponse.json({ error: "Failed to claim a job" }, { status: 500 });
  }
}
