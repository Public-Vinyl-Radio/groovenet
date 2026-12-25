import { NextResponse } from "next/server";
import { providerIdSchema } from "@groovenet/contracts";
import { importOfferService } from "@/server/services/importOfferService";
import { serviceOutcome } from "@/app/api/imports/outcome";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * An import provider's offer (#1679): the files it found, with their tags, duration and
 * hash. The app matches them; the answer says which are accepted, in review or known.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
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
    return serviceOutcome(await importOfferService.offer(id, body));
  } catch (error) {
    console.error("Failed to record import offers:", error);
    return NextResponse.json({ error: "Failed to record offers" }, { status: 500 });
  }
}
