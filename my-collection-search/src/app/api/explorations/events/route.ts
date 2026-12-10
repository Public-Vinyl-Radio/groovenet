import { NextRequest } from "next/server";
import {
  explorationEventsRequestSchema,
  explorationEventsResponseSchema,
} from "@groovenet/contracts";
import { logExplorations, sourceFor } from "@/server/services/explorationService";
import { explorationRoute } from "../routeUtils";

export const runtime = "nodejs";

/**
 * POST /api/explorations/events — log a batch of exploration events (#1437)
 * for the owner profile, against the owner's library. An event without a
 * `source` takes the calling client's (cli, mcp), else `genre_explore`, the
 * Explore tab's. Append-only; nothing is deduplicated.
 */
export async function POST(request: NextRequest) {
  return explorationRoute(
    request,
    { schema: explorationEventsRequestSchema, input: () => request.json(), ownerOnly: true },
    async (user, body) =>
      explorationEventsResponseSchema.parse({
        logged: await logExplorations(
          user.id,
          body.events,
          sourceFor(undefined, request, "genre_explore"),
        ),
      }),
  );
}
