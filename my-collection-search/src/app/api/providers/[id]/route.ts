import { NextResponse } from "next/server";
import { providerIdSchema } from "@groovenet/contracts";
import { providerRegistryService } from "@/server/services/providerRegistryService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A provider's heartbeat (#1676): its manifest and current health, sent at start and every
 * 30 s. Registration is the heartbeat, so the first one creates the provider.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!providerIdSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid provider id" }, { status: 400 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  try {
    const outcome = await providerRegistryService.heartbeat(id, body);
    return outcome.ok
      ? NextResponse.json(outcome.response)
      : NextResponse.json({ error: outcome.error }, { status: outcome.status });
  } catch (error) {
    console.error("Failed to record a provider heartbeat:", error);
    return NextResponse.json({ error: "Failed to record heartbeat" }, { status: 500 });
  }
}
