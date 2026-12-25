import { NextResponse } from "next/server";
import { providerIdSchema } from "@groovenet/contracts";
import { importOfferService } from "@/server/services/importOfferService";
import { serviceOutcome } from "@/app/api/imports/outcome";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Accepted offers an import provider should copy, and whether the owner asked for a scan (#1679). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!providerIdSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid provider id" }, { status: 400 });
  }
  try {
    return serviceOutcome(await importOfferService.next(id));
  } catch (error) {
    console.error("Failed to list accepted offers:", error);
    return NextResponse.json({ error: "Failed to list offers" }, { status: 500 });
  }
}
