import { NextResponse } from "next/server";
import type { z } from "zod";
import { getCurrentUser } from "@/server/auth/currentUser";
import type { User } from "@/types/user";

/**
 * Shared by the exploration log routes (#1437). Reads answer for the current
 * profile's own events; writes need the owner profile for now. A bad query
 * or body is a 400 naming the field.
 */
export async function explorationRoute<S extends z.ZodType>(
  request: Request,
  { schema, input, ownerOnly }: { schema: S; input: () => Promise<unknown>; ownerOnly?: boolean },
  run: (user: User, data: z.output<S>) => Promise<unknown>,
): Promise<NextResponse> {
  try {
    const user = await getCurrentUser(request);
    if (!user || (ownerOnly && !user.is_owner)) {
      return NextResponse.json(
        { error: ownerOnly ? "Owner profile required" : "Profile required" },
        { status: 403 },
      );
    }
    const parsed = schema.safeParse(await input());
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return NextResponse.json({ error: `${where}${issue.message}` }, { status: 400 });
    }
    return NextResponse.json(await run(user, parsed.data));
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    console.error("[Explorations API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}

/** The request's query string as an object. */
export const queryOf = (request: Request) => async () =>
  Object.fromEntries(new URL(request.url).searchParams);
