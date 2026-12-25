import { NextResponse } from "next/server";
import { providerRegistryService } from "@/server/services/providerRegistryService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every download provider that has registered, with its health and queue depth (#1676). */
export async function GET() {
  try {
    return NextResponse.json({ providers: await providerRegistryService.list() });
  } catch (error) {
    console.error("Failed to list download providers:", error);
    return NextResponse.json({ error: "Failed to list providers" }, { status: 500 });
  }
}
