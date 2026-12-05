import type { WrapperSession } from "@groovenet/contracts";
import { getRedisConnection } from "@/lib/redis";

/** The key the download worker refreshes (download-worker/worker/config.py). */
export const WRAPPER_STATUS_KEY = "wrapper:session";

/** The worker re-checks every two minutes; this is several missed checks. */
const STALE_AFTER_MS = 10 * 60_000;

const STATES = new Set(["signed_in", "signed_out", "unreachable"]);

/**
 * The Wrapper v2 session as the download worker last saw it (#1392). The wrapper is an
 * internal-only sidecar the app cannot reach, so the worker reports into Redis. No key
 * means no worker has a wrapper configured: null, and nothing in the UI.
 */
export async function readWrapperSession(now = Date.now()): Promise<WrapperSession | null> {
  const raw = await getRedisConnection().get(WRAPPER_STATUS_KEY);
  if (!raw) return null;
  let parsed: { state?: unknown; checked_at?: unknown };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const checkedAt = typeof parsed.checked_at === "number" ? parsed.checked_at : null;
  const fresh = checkedAt !== null && now - checkedAt <= STALE_AFTER_MS;
  const known = typeof parsed.state === "string" && STATES.has(parsed.state);
  return {
    state: fresh && known ? (parsed.state as WrapperSession["state"]) : "unknown",
    ...(checkedAt !== null ? { checked_at: new Date(checkedAt).toISOString() } : {}),
  };
}
