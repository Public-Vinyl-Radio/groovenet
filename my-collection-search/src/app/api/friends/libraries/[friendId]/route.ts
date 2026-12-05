import { NextRequest, NextResponse } from "next/server";
import { librarySettingsSchema, librarySettingsUpdateSchema } from "@groovenet/contracts";
import { librarySettingsRepository } from "@/server/repositories/librarySettingsRepository";

export const runtime = "nodejs";

/**
 * Change a library's settings (#1384): today, whether its Discogs import also
 * reads the wantlist. Offered on every library, friends' included, like the
 * import itself; the next import picks the change up.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ friendId: string }> },
) {
  try {
    const friendId = Number((await params).friendId);
    if (!Number.isInteger(friendId) || friendId <= 0)
      return NextResponse.json({ error: "Invalid library id" }, { status: 400 });
    const body = librarySettingsUpdateSchema.safeParse(await request.json());
    if (!body.success)
      return NextResponse.json({ error: body.error.issues[0].message }, { status: 400 });
    const settings = await librarySettingsRepository.update(friendId, body.data);
    if (!settings) return NextResponse.json({ error: "Library not found" }, { status: 404 });
    return NextResponse.json(librarySettingsSchema.parse(settings));
  } catch (error) {
    if (error instanceof SyntaxError)
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
