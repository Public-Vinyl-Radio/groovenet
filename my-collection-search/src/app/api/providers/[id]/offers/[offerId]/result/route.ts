import { NextResponse } from "next/server";
import { providerIdSchema } from "@groovenet/contracts";
import { importOfferService } from "@/server/services/importOfferService";
import { serviceOutcome } from "@/app/api/imports/outcome";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** An import provider's result for an accepted offer: the copied file, which the app attaches (#1679). */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; offerId: string }> },
) {
  const { id, offerId } = await params;
  const offer = Number(offerId);
  if (!providerIdSchema.safeParse(id).success || !Number.isInteger(offer) || offer < 1) {
    return NextResponse.json({ error: "Invalid provider or offer id" }, { status: 400 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  try {
    return serviceOutcome(await importOfferService.result(id, offer, body, req));
  } catch (error) {
    console.error("Failed to record an import result:", error);
    return NextResponse.json({ error: "Failed to record result" }, { status: 500 });
  }
}
