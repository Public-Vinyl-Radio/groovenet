/**
 * Whether this server process is draining (#1477).
 *
 * A deploy stops the old app colour with SIGTERM. Next's own handler then stops
 * accepting connections and waits for open responses (an audio stream) to
 * finish, for up to the container's stop grace period, while the new colour
 * already serves everything else. Background work started during that window
 * would be cut off when the process exits, so long jobs check `isDraining()`
 * before they start and leave the work to the new colour.
 */

const DRAINING_KEY = "__groovenetDraining";
const WATCHING_KEY = "__groovenetDrainWatch";

type GlobalWithDrain = typeof globalThis & {
  [DRAINING_KEY]?: boolean;
  [WATCHING_KEY]?: boolean;
};

export function isDraining(): boolean {
  return (globalThis as GlobalWithDrain)[DRAINING_KEY] === true;
}

/** Mark the process as draining. Idempotent. */
export function markDraining(): void {
  (globalThis as GlobalWithDrain)[DRAINING_KEY] = true;
}

/**
 * Start draining on SIGTERM, once per process. Adds a listener beside Next's
 * own, which still runs and decides when the process exits.
 */
export function watchForShutdown(): void {
  const g = globalThis as GlobalWithDrain;
  if (g[WATCHING_KEY]) return;
  g[WATCHING_KEY] = true;
  process.once("SIGTERM", () => {
    markDraining();
    console.log("[drain] SIGTERM: finishing open responses; no new background jobs");
  });
}

/** Exported for tests: the flags are process-wide. */
export function resetDrainState(): void {
  const g = globalThis as GlobalWithDrain;
  delete g[DRAINING_KEY];
  delete g[WATCHING_KEY];
}
