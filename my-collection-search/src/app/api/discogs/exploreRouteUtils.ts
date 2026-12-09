import { NextResponse } from "next/server";
import { discogsExploreQuerySchema } from "@groovenet/contracts";
import type { z } from "zod";
import { getCurrentUser } from "@/server/auth/currentUser";
import { hasDiscogsToken } from "@/server/services/discogsApiClient";
import {
  ExploreError,
  NO_TOKEN_MESSAGE,
  type ExploreOptions,
} from "@/server/services/discogsExploreService";

/**
 * Shared by the Discogs exploration routes (#1418): owner profile only for
 * now, query validation, and `ExploreError` → its status (409 without a
 * token, 404 unknown, 400 shared id, 502 Discogs refused). The work is in
 * `discogsExploreService`; these routes only wrap it.
 */
export async function exploreRoute<S extends z.ZodType>(
  request: Request,
  schema: S,
  run: (query: z.output<S>) => Promise<unknown>,
): Promise<NextResponse> {
  try {
    if (!(await getCurrentUser(request))?.is_owner) {
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    }
    // Before anything else, so a slug lookup never answers for a server that can't fetch.
    if (!hasDiscogsToken()) {
      return NextResponse.json({ error: NO_TOKEN_MESSAGE, code: "no_token" }, { status: 409 });
    }
    const parsed = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return NextResponse.json({ error: `${where}${issue.message}` }, { status: 400 });
    }
    return NextResponse.json(await run(parsed.data));
  } catch (error) {
    if (error instanceof ExploreError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("[Discogs explore API] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}

/** The shared query flags as service options. */
export function exploreOptions(query: z.output<typeof discogsExploreQuerySchema>): ExploreOptions {
  return {
    includeOwned: query.include_owned,
    formats: query.formats,
    refresh: query.refresh,
    maxPages: query.max_pages,
  };
}
