import type { AacFallbacksResponse } from "@groovenet/contracts";
import { NextResponse } from "next/server";
import { jobsApiService } from "@/server/services/jobsApiService";

export const dynamic = "force-dynamic";

// The tracks to queue again for lossless once the wrapper is signed in (#1392).
export async function GET() {
  try {
    const body: AacFallbacksResponse = { tracks: await jobsApiService.listAacFallbacks() };
    return NextResponse.json(body);
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    console.error("Error listing AAC fallbacks:", err);
    return NextResponse.json(
      { error: err.message || "Failed to list AAC fallbacks" },
      { status: 500 },
    );
  }
}
