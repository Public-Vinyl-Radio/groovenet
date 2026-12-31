import { NextResponse } from "next/server";
import { trashOrphansBodySchema, trashResponseSchema } from "@groovenet/contracts";
import { moveToTrash } from "@/server/services/audioTrashService";

export const dynamic = "force-dynamic";

/**
 * Move orphan files, or passed albums' audio, to the trash folder (#1719). The
 * server re-checks every item; what it cannot move comes back in `skipped`.
 * `dry_run` counts and sizes without moving.
 */
export async function POST(request: Request) {
  const parsed = trashOrphansBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message, details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  try {
    const result = await moveToTrash(parsed.data, { track: { request } });
    return NextResponse.json(trashResponseSchema.parse(result));
  } catch (error) {
    console.error("[storage] POST orphans/trash error:", error);
    return NextResponse.json({ error: "Failed to move files to the trash" }, { status: 500 });
  }
}
