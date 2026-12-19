import { NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteNowPlayingTokensSchema,
  registerNowPlayingTokenSchema,
} from "@/api-contract/pushTokens";
import { bearerIdentity } from "@/server/auth/currentUser";
import { nowPlayingPushRepository } from "@/server/repositories/nowPlayingPushRepository";

/**
 * Lock-screen push tokens from a paired iPhone (#1550). The household token
 * (#1538) is the device: each paired iPhone has its own. Storing a token never
 * sends a push. Tokens and request bodies are never logged or echoed.
 */
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

type Device = { tokenId: string; userId: string };

async function device(req: Request): Promise<Device | NextResponse> {
  const identity = await bearerIdentity(req);
  if (!identity?.tokenId) return json({ error: "A household token is required" }, 401);
  if (identity.scope === "ingest")
    return json({ error: "Token scope does not allow this request" }, 403);
  return { tokenId: identity.tokenId, userId: identity.user.id };
}

/** The address the request came in on, behind the proxy, for a client that doesn't say. */
function requestOrigin(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return host ? `${proto === "http" ? "http" : "https"}://${host}` : url.origin;
}

async function readJson(req: Request, optional: boolean): Promise<unknown> {
  const text = await req.text();
  if (!text.trim() && optional) return {};
  return JSON.parse(text);
}

function handle(run: (req: Request, device: Device) => Promise<NextResponse>) {
  return async (req: Request) => {
    try {
      const found = await device(req);
      if (found instanceof NextResponse) return found;
      return await run(req, found);
    } catch (error) {
      if (error instanceof z.ZodError || error instanceof SyntaxError)
        return json({ error: "Invalid request" }, 400);
      console.error("[now-playing-push] token route failed");
      return json({ error: "Push token operation failed" }, 500);
    }
  };
}

export const registerNowPlayingToken = handle(async (req, { tokenId, userId }) => {
  const body = registerNowPlayingTokenSchema.parse(await readJson(req, false));
  const { changed } = await nowPlayingPushRepository.register({
    apiTokenId: tokenId,
    userId,
    kind: body.kind,
    token: body.token,
    playerId: body.kind === "session" ? (body.player_id as string) : null,
    sessionId: body.kind === "session" ? (body.session_id as string) : null,
    serverUrl: (body.server_url ?? requestOrigin(req)).replace(/\/+$/, ""),
  });
  return json({ registered: true, changed });
});

export const deleteNowPlayingTokens = handle(async (req, { tokenId }) => {
  const body = deleteNowPlayingTokensSchema.parse(await readJson(req, true));
  const deleted = await nowPlayingPushRepository.remove(tokenId, {
    token: body.token,
    kind: body.kind,
    playerId: body.player_id,
  });
  return json({ deleted });
});
