import { NextRequest } from "next/server";
import { explorationTopicsResponseSchema } from "@groovenet/contracts";
import { z } from "zod";
import { explorationTopics } from "@/server/services/explorationService";
import { explorationRoute, queryOf } from "../routeUtils";

export const runtime = "nodejs";

/**
 * GET /api/explorations/topics — "what have I explored" (#1437): each topic
 * of the current profile with its counts by kind and its first and last
 * activity, most recent first.
 */
export async function GET(request: NextRequest) {
  return explorationRoute(
    request,
    { schema: z.object({}), input: queryOf(request) },
    async (user) =>
      explorationTopicsResponseSchema.parse({ topics: await explorationTopics(user.id) }),
  );
}
