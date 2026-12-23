import { NextResponse } from "next/server";
import { albumOfTheDayStatsQuerySchema } from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { readAlbumOfTheDayStats } from "@/server/albumOfTheDay/albumOfTheDayService";

export const runtime = "nodejs";

/**
 * GET /api/albums/of-the-day/stats?days=&since=: the calling profile's
 * per-engine hit rates against the random baseline, hit rate by slot, Ollama
 * fallbacks, and the vinyl-day rate since the first pick (#1628). Read only.
 */
export async function GET(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) return NextResponse.json({ error: "Profile required" }, { status: 401 });
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const query = albumOfTheDayStatsQuerySchema.safeParse(params);
    if (!query.success) {
      return NextResponse.json({ error: query.error.issues[0].message }, { status: 400 });
    }
    if (query.data.days != null && query.data.since) {
      return NextResponse.json({ error: "Use days or since, not both" }, { status: 400 });
    }
    return NextResponse.json(await readAlbumOfTheDayStats(user.id, query.data), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(
      "[album-of-the-day] stats failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json({ error: "Could not read album of the day stats" }, { status: 500 });
  }
}
