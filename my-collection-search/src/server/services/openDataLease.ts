import type { getRedisConnection } from "@/lib/redis";

type Redis = Pick<ReturnType<typeof getRedisConnection>, "set" | "get" | "eval">;

/**
 * One open-data run at a time, artists (#1333) or albums (#1371), so two runs
 * never double the request rate the per-client pacing allows. The key keeps
 * its #1333 name so a run started before an upgrade still holds it.
 */
export const OPEN_DATA_OFF_MESSAGE =
  "Open data sources are off. Turn them on in Settings → Open data first.";
export const OPEN_DATA_LOCK = "artistcontext:lock";
const LEASE_SECONDS = 120;

export async function acquireOpenDataLease(redis: Redis, id: string): Promise<boolean> {
  return Boolean(await redis.set(OPEN_DATA_LOCK, id, "EX", LEASE_SECONDS, "NX"));
}

export async function releaseOpenDataLease(redis: Redis, id: string): Promise<void> {
  await redis.eval(
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
    1,
    OPEN_DATA_LOCK,
    id,
  );
}

/** Renews the lease every 30 s; `lost()` turns true once another holder has it or Redis fails. */
export function keepOpenDataLease(redis: Redis, id: string) {
  let lost = false;
  const timer = setInterval(() => {
    void redis
      .eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('expire', KEYS[1], 120) else return 0 end",
        1,
        OPEN_DATA_LOCK,
        id,
      )
      .then((renewed) => {
        if (renewed !== 1) lost = true;
      })
      .catch(() => {
        lost = true;
      });
  }, 30000);
  return {
    lost: async () => lost || (await redis.get(OPEN_DATA_LOCK)) !== id,
    stop: () => clearInterval(timer),
  };
}

export async function holdsOpenDataLease(redis: Redis, id: string): Promise<boolean> {
  return (await redis.get(OPEN_DATA_LOCK)) === id;
}
