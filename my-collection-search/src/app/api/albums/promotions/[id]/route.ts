import { NextRequest, NextResponse } from "next/server";
import { albumPromotionDetailSchema, albumPromotionIdParamsSchema } from "@groovenet/contracts";
import { albumPromotionService } from "@/server/services/albumPromotionService";

export const runtime = "nodejs";

/**
 * GET /api/albums/promotions/{id} — one promotion with both tracklists and,
 * while it is pending, the mapping a promote would use (#1387).
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsed = albumPromotionIdParamsSchema.safeParse(await params);
    if (!parsed.success) {
      return NextResponse.json({ error: "id must be a positive integer" }, { status: 400 });
    }
    const detail = await albumPromotionService.get(parsed.data.id);
    if (!detail) return NextResponse.json({ error: "Promotion not found" }, { status: 404 });
    return NextResponse.json(albumPromotionDetailSchema.parse(detail));
  } catch (error) {
    console.error("[Album Promotions API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
