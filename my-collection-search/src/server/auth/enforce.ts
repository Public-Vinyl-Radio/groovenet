import { NextResponse } from "next/server";
import { bearerIdentity, cookieIdentity } from "./currentUser";
import type { TokenScope } from "@/types/user";

/** POSTs that only read: a body too long for a query string, never a write (#1618). */
const READ_ONLY_POSTS = new Set(["POST /api/tracks/batch"]);

/** A provider's own secret file (#1724): its content goes to `provider` and `write` tokens only. */
const SECRET_FILE_PATH = /^\/api\/providers\/[^/]+\/files\/[^/]+$/;

/**
 * What a `provider` token may call (#1676, design Q5): register, claim jobs, report on
 * them and post its own usage. Nothing that reads or changes the library.
 */
function providerScopeAllows(method: string, path: string): boolean {
  return (
    (method === "PUT" && /^\/api\/providers\/[^/]+$/.test(path)) ||
    (method === "POST" && /^\/api\/providers\/[^/]+\/jobs\/next$/.test(path)) ||
    (method === "POST" &&
      /^\/api\/providers\/[^/]+\/offers(?:\/next|\/\d+\/result)?$/.test(path)) ||
    (method === "POST" && /^\/api\/provider-jobs\/[^/]+\/(?:progress|result)$/.test(path)) ||
    (method === "POST" && path === "/api/telemetry/usage") ||
    (method === "GET" && SECRET_FILE_PATH.test(path))
  );
}

/** Deliberately exact: ingest credentials cannot administer indexing or read the library. */
export function scopeAllows(scope: TokenScope, method: string, path: string): boolean {
  if (scope === "write") return true;
  if (scope === "read")
    return (
      (["GET", "HEAD", "OPTIONS"].includes(method) && !SECRET_FILE_PATH.test(path)) ||
      READ_ONLY_POSTS.has(`${method} ${path}`)
    );
  if (scope === "provider") return providerScopeAllows(method, path);
  return (
    (method === "POST" && path === "/api/audio/ingest") ||
    (method === "POST" && /^\/api\/audio\/ingest\/[^/]+\/(?:claim|result)$/.test(path)) ||
    (method === "POST" && /^\/api\/set-derivations\/[^/]+\/(?:claim|result)$/.test(path)) ||
    (["GET", "POST", "PATCH"].includes(method) && path === "/api/fingerprints")
  );
}
/**
 * `AUTH_PROFILE_PICKER=false` (#1657) removes the tokenless way in: the picker's two routes need a
 * token like every other, and a profile cookie alone no longer opens anything. Default on.
 */
export function profilePickerEnabled(): boolean {
  return process.env.AUTH_PROFILE_PICKER !== "false";
}

/** The picker must work on a fresh device even when machine token enforcement is enabled. */
export async function enforceApiAuth(req: Request): Promise<NextResponse | null> {
  if (process.env.AUTH_REQUIRE_TOKENS !== "true") return null;
  const path = new URL(req.url).pathname.replace(/\/$/, "");
  const token = await bearerIdentity(req);
  // A supplied bearer takes precedence over a cookie, including scope restrictions.
  if (token)
    return scopeAllows(token.scope, req.method, path)
      ? null
      : NextResponse.json({ error: "Token scope does not allow this request" }, { status: 403 });
  if (!profilePickerEnabled())
    return NextResponse.json({ error: "This server requires an API token" }, { status: 401 });
  if (
    (path === "/api/profiles" && req.method === "GET") ||
    (path === "/api/profiles/select" && req.method === "POST")
  )
    return null;
  if (await cookieIdentity(req)) return null;
  return NextResponse.json({ error: "Select a profile or supply an API token" }, { status: 401 });
}
