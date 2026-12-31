import { NextResponse } from "next/server";
import {
  trashActionBodySchema,
  trashActionResponseSchema,
  trashListResponseSchema,
} from "@groovenet/contracts";
import { emptyTrash, listTrash, restoreTrash } from "@/server/services/audioTrashService";

export const dynamic = "force-dynamic";

/** What waits in the audio trash (#1719), with the retention in days. */
export async function GET() {
  try {
    return NextResponse.json(trashListResponseSchema.parse(await listTrash()));
  } catch (error) {
    console.error("[storage] GET trash error:", error);
    return NextResponse.json({ error: "Failed to read the trash" }, { status: 500 });
  }
}

/** Restore one batch (or all), or empty the trash for good. */
export async function POST(request: Request) {
  const parsed = trashActionBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Body must be {action:'restore', batch_id?} or {action:'empty'}" },
      { status: 400 },
    );
  }
  try {
    const result =
      parsed.data.action === "restore"
        ? await restoreTrash(parsed.data.batch_id, { track: { request } })
        : await emptyTrash({ track: { request } });
    return NextResponse.json(trashActionResponseSchema.parse(result));
  } catch (error) {
    console.error("[storage] POST trash error:", error);
    return NextResponse.json({ error: "Failed to update the trash" }, { status: 500 });
  }
}
