import {
  deleteNowPlayingTokensSchema,
  registerNowPlayingTokenSchema,
} from "@/api-contract/pushTokens";
import { nowPlayingPushRepository } from "@/server/repositories/nowPlayingPushRepository";
import { householdDeviceRoute, noStoreJson, readJson } from "./householdDevice";

/**
 * Lock-screen push tokens from a paired iPhone (#1550). The household token
 * (#1538) is the device: each paired iPhone has its own. Storing a token never
 * sends a push. Tokens and request bodies are never logged or echoed.
 */
const json = noStoreJson;
const handle = householdDeviceRoute("now-playing-push");

/** The address the request came in on, behind the proxy, for a client that doesn't say. */
function requestOrigin(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return host ? `${proto === "http" ? "http" : "https"}://${host}` : url.origin;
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
    environment: body.environment ?? null,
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
