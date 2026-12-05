import { NextResponse } from "next/server";
import type { WrapperHealthResponse } from "@groovenet/contracts";
import { wrapperHealthResponseSchema } from "@/api-contract/schemas";
import { readWrapperSession } from "@/server/services/wrapperSessionService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Unhealthy means lossless downloads are quietly coming down as AAC (#1392). An install
// without the lossless profile has no session to report and is always healthy, as is one
// whose worker has stopped reporting: the worker's own heartbeat covers that.
export async function GET() {
  try {
    const session = await readWrapperSession();
    let body: WrapperHealthResponse;
    if (!session) {
      body = { healthy: true, configured: false };
    } else {
      const reason =
        session.state === "signed_out"
          ? "wrapper-signed-out"
          : session.state === "unreachable"
            ? "wrapper-unreachable"
            : undefined;
      body = {
        healthy: !reason,
        configured: true,
        state: session.state,
        ...(session.checked_at ? { checked_at: session.checked_at } : {}),
        ...(reason ? { reason } : {}),
      };
    }
    return NextResponse.json(wrapperHealthResponseSchema.parse(body), {
      status: body.healthy ? 200 : 503,
    });
  } catch (error) {
    console.error("Failed to read the wrapper session:", error);
    return NextResponse.json(
      { healthy: false, configured: true, reason: "status-unavailable" },
      { status: 503 },
    );
  }
}
