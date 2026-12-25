import {
  isSupportedProviderContract,
  providerHealthSchema,
  type WrapperSession,
} from "@groovenet/contracts";
import { getRedisConnection } from "@/lib/redis";
import { downloadProviderRepository } from "@/server/repositories/downloadProviderRepository";

/** The key the download worker refreshes (download-worker/worker/config.py). */
export const WRAPPER_STATUS_KEY = "wrapper:session";

/** The worker re-checks every two minutes; this is several missed checks. */
const STALE_AFTER_MS = 10 * 60_000;

const STATES = new Set(["signed_in", "signed_out", "unreachable"]);

/** The provider that owns the wrapper, and the check on its heartbeat that carries the session. */
export const WRAPPER_PROVIDER_ID = "apple-music";
export const WRAPPER_CHECK_ID = "session";

function sessionState(
  state: unknown,
  checkedAt: number | null,
  now: number,
): WrapperSession["state"] {
  const fresh = checkedAt !== null && now - checkedAt <= STALE_AFTER_MS;
  const known = typeof state === "string" && STATES.has(state);
  return fresh && known ? (state as WrapperSession["state"]) : "unknown";
}

/**
 * The session as the `apple-music` provider's `session` check reports it (#1676), or
 * null when that provider has not sent one: an older worker, or an install without the
 * wrapper. Any failure is null too, so the Redis key below still answers.
 */
async function readProviderSession(now: number): Promise<WrapperSession | null> {
  try {
    const row = await downloadProviderRepository.get(WRAPPER_PROVIDER_ID);
    if (!row || !isSupportedProviderContract(row.contract)) return null;
    const health = providerHealthSchema.safeParse(row.health);
    const check = health.success
      ? health.data.checks?.find((candidate) => candidate.id === WRAPPER_CHECK_ID)
      : undefined;
    if (!check) return null;
    const parsed = Date.parse(check.checked_at);
    const checkedAt = Number.isNaN(parsed) ? null : parsed;
    return {
      state: sessionState(check.state, checkedAt, now),
      ...(checkedAt !== null ? { checked_at: new Date(checkedAt).toISOString() } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * The Wrapper v2 session as the download worker last saw it (#1392). The wrapper is an
 * internal-only sidecar the app cannot reach, so the worker reports it: as the
 * `apple-music` provider's `session` check (#1676), and still into Redis, which is what
 * an older worker writes and an older app reads. No report at all means no worker has a
 * wrapper configured: null, and nothing in the UI.
 */
export async function readWrapperSession(now = Date.now()): Promise<WrapperSession | null> {
  const fromProvider = await readProviderSession(now);
  if (fromProvider) return fromProvider;
  const raw = await getRedisConnection().get(WRAPPER_STATUS_KEY);
  if (!raw) return null;
  let parsed: { state?: unknown; checked_at?: unknown };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const checkedAt = typeof parsed.checked_at === "number" ? parsed.checked_at : null;
  return {
    state: sessionState(parsed.state, checkedAt, now),
    ...(checkedAt !== null ? { checked_at: new Date(checkedAt).toISOString() } : {}),
  };
}
