import { NextRequest, NextResponse } from "next/server";
import {
  albumPromotionIdParamsSchema,
  albumPromotionKeepResponseSchema,
} from "@groovenet/contracts";
import { albumPromotionService } from "@/server/services/albumPromotionService";

export const runtime = "nodejs";

/**
 * POST /api/albums/promotions/{id}/keep — keep both albums (#1387): the wanted
 * one stays wanted and this pair is never offered again. Repeatable.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsed = albumPromotionIdParamsSchema.safeParse(await params);
    if (!parsed.success) {
      return NextResponse.json({ error: "id must be a positive integer" }, { status: 400 });
    }
    const outcome = await albumPromotionService.keep(parsed.data.id);
    if (outcome.kind === "not_found") {
      return NextResponse.json({ error: "Promotion not found" }, { status: 404 });
    }
    if (outcome.kind === "promoted") {
      return NextResponse.json({ error: "Already promoted" }, { status: 409 });
    }
    return NextResponse.json(
      albumPromotionKeepResponseSchema.parse({ promotion: outcome.promotion }),
    );
  } catch (error) {
    console.error("[Album Promotions API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
