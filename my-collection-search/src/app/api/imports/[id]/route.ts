import { NextResponse } from "next/server";
import { importOfferService } from "@/server/services/importOfferService";
import { serviceOutcome } from "@/app/api/imports/outcome";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Settle a file in review: attach it to a track (fill or replace), or skip it (#1679). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) {
    return NextResponse.json({ error: "Invalid import id" }, { status: 400 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  try {
    return serviceOutcome(await importOfferService.resolve(id, body));
  } catch (error) {
    console.error("Failed to settle an import:", error);
    return NextResponse.json({ error: "Failed to settle import" }, { status: 500 });
  }
}
