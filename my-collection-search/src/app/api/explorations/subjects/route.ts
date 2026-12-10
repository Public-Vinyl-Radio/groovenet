import { NextRequest } from "next/server";
import {
  explorationSubjectsQuerySchema,
  explorationSubjectsResponseSchema,
} from "@groovenet/contracts";
import { explorationSubjects } from "@/server/services/explorationService";
import { explorationRoute, queryOf } from "../routeUtils";

export const runtime = "nodejs";

/**
 * GET /api/explorations/subjects?ids=master:1,release:2 — the current
 * profile's latest state for each Discogs subject asked (#1437): counts by
 * kind, the latest action and whether it is dismissed, so "shown 4 times,
 * never acted on" reads apart from "passed". Subjects never logged are left out.
 */
export async function GET(request: NextRequest) {
  return explorationRoute(
    request,
    { schema: explorationSubjectsQuerySchema, input: queryOf(request) },
    async (user, query) =>
      explorationSubjectsResponseSchema.parse({
        subjects: await explorationSubjects(user.id, query.ids),
      }),
  );
}
