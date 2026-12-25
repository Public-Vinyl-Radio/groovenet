import { NextResponse } from "next/server";
import { z } from "zod";
import { bearerIdentity } from "@/server/auth/currentUser";

/**
 * Routes a paired iPhone calls with its household token (#1538), which stands
 * for the device: push tokens for the lock screen (#1550) and for banners
 * (#1577). Tokens and request bodies are never logged or echoed.
 */
export const noStoreJson = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export type HouseholdDevice = { tokenId: string; userId: string };

async function device(req: Request): Promise<HouseholdDevice | NextResponse> {
  const identity = await bearerIdentity(req);
  if (!identity?.tokenId) return noStoreJson({ error: "A household token is required" }, 401);
  if (identity.scope === "ingest" || identity.scope === "provider")
    return noStoreJson({ error: "Token scope does not allow this request" }, 403);
  return { tokenId: identity.tokenId, userId: identity.user.id };
}

/** The JSON body; an empty one is `{}` when the body is optional. */
export async function readJson(req: Request, optional: boolean): Promise<unknown> {
  const text = await req.text();
  if (!text.trim() && optional) return {};
  return JSON.parse(text);
}

/**
 * Wraps a handler with the household-device check and error mapping: a bad
 * body is a 400, anything else a 500 logged under `label` with no details.
 */
export function householdDeviceRoute(label: string) {
  return (run: (req: Request, device: HouseholdDevice) => Promise<NextResponse>) =>
    async (req: Request) => {
      try {
        const found = await device(req);
        if (found instanceof NextResponse) return found;
        return await run(req, found);
      } catch (error) {
        if (error instanceof z.ZodError || error instanceof SyntaxError)
          return noStoreJson({ error: "Invalid request" }, 400);
        console.error(`[${label}] token route failed`);
        return noStoreJson({ error: "Push token operation failed" }, 500);
      }
    };
}
