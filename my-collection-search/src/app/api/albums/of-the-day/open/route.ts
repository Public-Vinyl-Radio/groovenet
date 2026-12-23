import { NextResponse } from "next/server";
import { albumOfTheDayOpenBodySchema } from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { openAlbumOfTheDayPick } from "@/server/albumOfTheDay/albumOfTheDayService";

export const runtime = "nodejs";

/**
 * POST /api/albums/of-the-day/open {date, slot}: records that the calling
 * profile opened a pick's card on iOS or the web (#1644). The first open
 * sticks. An extra signal beside the spin-based hit, never part of it.
 */
export async function POST(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) return NextResponse.json({ error: "Profile required" }, { status: 401 });
    const body = albumOfTheDayOpenBodySchema.safeParse(await request.json().catch(() => null));
    if (!body.success) {
      return NextResponse.json({ error: body.error.issues[0].message }, { status: 400 });
    }
    const opened = await openAlbumOfTheDayPick(user.id, body.data);
    if (!opened) return NextResponse.json({ error: "No such pick" }, { status: 404 });
    return NextResponse.json(opened, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error(
      "[album-of-the-day] open failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json({ error: "Could not record the open" }, { status: 500 });
  }
}
