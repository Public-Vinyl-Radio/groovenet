import { NextResponse } from "next/server";
import { importOfferService } from "@/server/services/importOfferService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Imports review list (#1679): files waiting for the owner, and how the rest went. */
export async function GET() {
  try {
    return NextResponse.json(await importOfferService.list());
  } catch (error) {
    console.error("Failed to list imports:", error);
    return NextResponse.json({ error: "Failed to list imports" }, { status: 500 });
  }
}
