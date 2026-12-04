import { NextRequest, NextResponse } from "next/server";
import {
  albumFactsBackfillEstimateQuerySchema,
  albumFactsBackfillEstimateSchema,
} from "@groovenet/contracts";
import { AlbumFactsError } from "@/server/services/albumExtractedFactsService";
import { albumFactsBackfillService } from "@/server/services/albumFactsBackfillService";

export const runtime = "nodejs";

/**
 * How many albums a fact extraction run would send to the model, and how long
 * that should take from the measured time per album (#1334). Calls no model.
 */
export async function GET(request: NextRequest) {
  try {
    const params = Object.fromEntries(request.nextUrl.searchParams);
    const parsed = albumFactsBackfillEstimateQuerySchema.safeParse(params);
    if (!parsed.success)
      return NextResponse.json({ error: "Invalid estimate request" }, { status: 400 });
    const estimate = await albumFactsBackfillService.estimate(parsed.data);
    return NextResponse.json(albumFactsBackfillEstimateSchema.parse(estimate));
  } catch (error) {
    if (error instanceof AlbumFactsError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Error estimating album fact extraction:", error);
    return NextResponse.json({ error: "Failed to estimate" }, { status: 500 });
  }
}
