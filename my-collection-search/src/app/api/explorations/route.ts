import { NextRequest } from "next/server";
import { explorationListQuerySchema, explorationListResponseSchema } from "@groovenet/contracts";
import { listExplorations } from "@/server/services/explorationService";
import { explorationRoute, queryOf } from "./routeUtils";

export const runtime = "nodejs";

/**
 * GET /api/explorations?topic=&kind=&since=&limit= — the current profile's
 * exploration log (#1437), newest first. `topic` matches case-insensitively;
 * `kind` takes one kind or several, comma-separated; `limit` defaults to 50.
 */
export async function GET(request: NextRequest) {
  return explorationRoute(
    request,
    { schema: explorationListQuerySchema, input: queryOf(request) },
    async (user, query) =>
      explorationListResponseSchema.parse({ events: await listExplorations(user.id, query) }),
  );
}
