import { NextResponse } from "next/server";
import { importOfferService } from "@/server/services/importOfferService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Scan now" (#1679): the import providers scan their folder at their next poll. */
export async function POST() {
  try {
    return NextResponse.json({ requested: await importOfferService.requestScan() });
  } catch (error) {
    console.error("Failed to request a scan:", error);
    return NextResponse.json({ error: "Failed to request a scan" }, { status: 500 });
  }
}
