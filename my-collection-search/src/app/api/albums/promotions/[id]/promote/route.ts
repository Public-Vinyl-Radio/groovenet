import { NextRequest, NextResponse } from "next/server";
import {
  albumPromotionIdParamsSchema,
  albumPromotionPromoteRequestSchema,
  albumPromotionPromoteResponseSchema,
} from "@groovenet/contracts";
import { albumPromotionService } from "@/server/services/albumPromotionService";

export const runtime = "nodejs";

/**
 * POST /api/albums/promotions/{id}/promote — move the wanted album's audio,
 * ratings, plays, notes and playlist entries to the owned pressing, track by
 * track, in one transaction (#1387). `pairs` fixes the mapping; `dry_run`
 * returns the mapping and moves nothing. Promoting again changes nothing and
 * returns the first result with `already_promoted`.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsedId = albumPromotionIdParamsSchema.safeParse(await params);
    if (!parsedId.success) {
      return NextResponse.json({ error: "id must be a positive integer" }, { status: 400 });
    }
    const text = await request.text();
    let raw: unknown;
    try {
      raw = text.trim() ? JSON.parse(text) : undefined;
    } catch {
      return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
    }
    const body = albumPromotionPromoteRequestSchema.safeParse(raw);
    if (!body.success) {
      return NextResponse.json({ error: "Invalid pairs or dry_run" }, { status: 400 });
    }
    const outcome = await albumPromotionService.promote(parsedId.data.id, body.data);
    switch (outcome.kind) {
      case "ok":
        return NextResponse.json(albumPromotionPromoteResponseSchema.parse(outcome.response));
      case "not_found":
        return NextResponse.json({ error: "Promotion not found" }, { status: 404 });
      case "kept":
        return NextResponse.json({ error: "Both albums were kept" }, { status: 409 });
      case "stale":
        return NextResponse.json(
          { error: "The wanted album is no longer wanted, or the other no longer owned" },
          { status: 409 },
        );
      default:
        return NextResponse.json({ error: outcome.message }, { status: 400 });
    }
  } catch (error) {
    console.error("[Album Promotions API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
