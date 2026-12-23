import { NextResponse } from "next/server";
import { albumOfTheDayQuerySchema } from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { readAlbumOfTheDay } from "@/server/albumOfTheDay/albumOfTheDayService";

export const runtime = "nodejs";

/**
 * GET /api/albums/of-the-day?date=&days=: the calling profile's album-of-the-day
 * picks (#1627), newest first, with each pick's engine, sides, reason and hit,
 * and each day's vinyl spins. Read only: the timer computes and pushes.
 */
export async function GET(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) return NextResponse.json({ error: "Profile required" }, { status: 401 });
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const query = albumOfTheDayQuerySchema.safeParse(params);
    if (!query.success) {
      return NextResponse.json({ error: query.error.issues[0].message }, { status: 400 });
    }
    return NextResponse.json(await readAlbumOfTheDay(user.id, query.data), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(
      "[album-of-the-day] read failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json({ error: "Could not read album of the day" }, { status: 500 });
  }
}
