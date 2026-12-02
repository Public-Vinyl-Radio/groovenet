import { NextResponse } from "next/server";
import {
  artistContextBackfillRequestSchema,
  artistContextBackfillRunSchema,
} from "@groovenet/contracts";
import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { ArtistProfileError } from "@/server/services/artistProfileService";
import { artistContextBackfillService } from "@/server/services/artistContextBackfillService";

export const runtime = "nodejs";

/**
 * Match artists to Wikipedia, Wikidata, MusicBrainz and Commons (#1333). Refused
 * with 409 while the open-data setting is off. Returns at once; poll
 * `/api/artists/context/backfill/{runId}`.
 */
export const POST = withRateLimit(RATE_LIMIT_POLICIES.discogsImport, async (req: Request) => {
  try {
    const text = await req.text();
    const parsed = artistContextBackfillRequestSchema.safeParse(text ? JSON.parse(text) : {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid backfill request", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const run = await artistContextBackfillService.start(parsed.data);
    return NextResponse.json(artistContextBackfillRunSchema.parse(run), { status: 202 });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const err = error instanceof Error ? error : new Error(String(error));
    if (!(error instanceof ArtistProfileError))
      console.error("Error starting open-data backfill:", err);
    return NextResponse.json(
      { error: err.message || "Failed to start backfill" },
      { status: error instanceof ArtistProfileError ? error.status : 500 },
    );
  }
});
