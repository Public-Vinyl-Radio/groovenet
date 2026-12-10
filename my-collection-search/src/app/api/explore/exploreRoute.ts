import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth/currentUser";
import { hasDiscogsToken } from "@/server/services/discogsApiClient";
import { ExploreError, NO_TOKEN_MESSAGE } from "@/server/services/discogsExploreService";
import type { User } from "@/types/user";
import type { z } from "zod";

/**
 * Shared by the Explore routes (#1438): owner profile only, 409 `no_token`
 * before anything else, a 400 naming the bad field, and `ExploreError` → its
 * status. The work is in `exploreGenreService`.
 */
export async function exploreGenreRoute<S extends z.ZodType>(
  request: Request,
  { schema, input }: { schema: S; input: () => Promise<unknown> },
  run: (user: User, data: z.output<S>) => Promise<NextResponse | unknown>,
): Promise<NextResponse> {
  try {
    const user = await getCurrentUser(request);
    if (!user?.is_owner) {
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    }
    if (!hasDiscogsToken()) {
      return NextResponse.json({ error: NO_TOKEN_MESSAGE, code: "no_token" }, { status: 409 });
    }
    const parsed = schema.safeParse(await input());
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return NextResponse.json({ error: `${where}${issue.message}` }, { status: 400 });
    }
    const result = await run(user, parsed.data);
    return result instanceof NextResponse ? result : NextResponse.json(result);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    if (error instanceof ExploreError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("[Explore API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
