import { NextResponse } from "next/server";
import { trackBulkUpdateBodySchema } from "@/api-contract/schemas";
import { applyTrackUpdate } from "@/server/services/trackUpdateService";

/**
 * Several `PATCH /api/tracks` bodies in one request (#1390): the album
 * enrichment screen's Save all. Tracks are applied in order, each exactly as
 * the single-track route would, and one failing does not stop the rest; the
 * response says what happened to each.
 */
export async function PATCH(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = trackBulkUpdateBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const results = [];
  for (const body of parsed.data.tracks) {
    const { status, body: out } = await applyTrackUpdate(body, req);
    const ok = status >= 200 && status < 300;
    results.push({
      track_id: body.track_id,
      friend_id: body.friend_id,
      status,
      ...(ok ? { track: out } : { error: String(out.error ?? `HTTP ${status}`) }),
    });
  }
  const saved = results.filter((result) => "track" in result).length;
  return NextResponse.json({ results, saved, failed: results.length - saved });
}
