import { hostname } from "node:os";
import { randomBytes } from "node:crypto";
import {
  ApnsClient,
  apnsProviderFor,
  NOWPLAYING_PUSH,
  readApnsConfig,
  type ApnsConfig,
} from "./apnsClient";
import { NowPlayingPushSender, type NowPlayingPushDeps } from "./nowPlayingPushSender";
import { followPlayerEvents, type PlayerStreamHandlers } from "./playerEventStream";
import { nowPlayingPushRepository } from "@/server/repositories/nowPlayingPushRepository";
import { isDraining } from "@/server/services/drainState";

/**
 * Runs the lock-screen push sender (#1550) in whichever app process holds the
 * sender lease. Both blue/green colours run this during a deploy (#1477); the
 * lease row lets one follow the player worker and send, and the other take
 * over once the first lets go (drain) or stops renewing (crash).
 *
 * Off, with no timer at all, unless APNs and the player worker are both set up.
 */

export const LEASE_SECONDS = 30;
export const RENEW_MS = 10_000;

export type NowPlayingPushServiceDeps = {
  config: ApnsConfig;
  workerUrl: string;
  apiKey: string;
  owner?: string;
  repo?: Pick<typeof nowPlayingPushRepository, "acquireLease" | "releaseLease" | "setEnvironment"> &
    NowPlayingPushDeps["repo"];
  push?: NowPlayingPushDeps["push"];
  follow?: (handlers: PlayerStreamHandlers) => () => void;
  draining?: () => boolean;
  timing?: NowPlayingPushDeps["timing"];
};

export class NowPlayingPushService {
  readonly owner: string;
  private sender: NowPlayingPushSender | null = null;
  private unfollow: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private client: ApnsClient | null = null;
  private readonly repo: NonNullable<NowPlayingPushServiceDeps["repo"]>;
  private ticking = false;
  private known = new Set<string>();

  constructor(private readonly deps: NowPlayingPushServiceDeps) {
    this.owner = deps.owner ?? `${hostname()}-${process.pid}-${randomBytes(4).toString("hex")}`;
    this.repo = deps.repo ?? nowPlayingPushRepository;
  }

  get leading(): boolean {
    return this.sender !== null;
  }

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), RENEW_MS);
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.leading) {
      this.lead(false);
      await this.repo.releaseLease(this.owner).catch(() => undefined);
    }
  }

  /** Takes, renews or gives up the lease, and starts or stops sending to match. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if ((this.deps.draining ?? isDraining)()) {
        await this.stop();
        return;
      }
      let held = false;
      try {
        held = await this.repo.acquireLease(this.owner, LEASE_SECONDS);
      } catch (error) {
        console.warn(
          `[now-playing-push] lease: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (held !== this.leading) this.lead(held);
    } finally {
      this.ticking = false;
    }
  }

  private lead(on: boolean): void {
    if (!on) {
      this.unfollow?.();
      this.unfollow = null;
      this.sender?.stop();
      this.sender = null;
      this.client?.close();
      this.client = null;
      this.known.clear();
      console.info("[now-playing-push] no longer sending");
      return;
    }
    let push = this.deps.push;
    if (!push) {
      const client = new ApnsClient(
        this.deps.config,
        undefined,
        undefined,
        apnsProviderFor(this.deps.config),
      );
      this.client = client;
      push = async (token, payload, environment) => {
        const result = await client.sendTo(token, payload, NOWPLAYING_PUSH, environment);
        if (result.environment && !environment) {
          // Best effort: a failed write only means the next push learns it again.
          await this.repo.setEnvironment(token, result.environment).catch(() => undefined);
        }
        return result.outcome;
      };
    }
    const sender = new NowPlayingPushSender({ repo: this.repo, push, timing: this.deps.timing });
    this.sender = sender;
    const follow =
      this.deps.follow ??
      ((handlers: PlayerStreamHandlers) =>
        followPlayerEvents({ workerUrl: this.deps.workerUrl, apiKey: this.deps.apiKey }, handlers));
    this.unfollow = follow({
      players: (players) => {
        const ids = new Set(players.map((p) => p.id));
        for (const id of this.known) if (!ids.has(id)) sender.forget(id);
        this.known = ids;
        for (const player of players) sender.observe(player);
      },
      snapshot: (player) => {
        this.known.add(player.id);
        sender.observe(player);
      },
    });
    console.info(
      `[now-playing-push] sending lock-screen pushes (APNs ${this.deps.config.env} for tokens with no environment)`,
    );
  }
}

const STARTED_KEY = "__groovenetNowPlayingPush";

/** Starts the sender once per process, when APNs and the player worker are configured. */
export function startNowPlayingPush(
  env: Record<string, string | undefined> = process.env,
): NowPlayingPushService | null {
  const g = globalThis as typeof globalThis & { [STARTED_KEY]?: NowPlayingPushService };
  if (g[STARTED_KEY]) return g[STARTED_KEY];
  const config = readApnsConfig(env);
  if (!config) return null;
  const workerUrl = env.PLAYER_WORKER_URL;
  const apiKey = env.PLAYER_API_KEY;
  if (!workerUrl || !apiKey || apiKey.length < 32) {
    console.info("[now-playing-push] APNs is set but server players are not; push is off");
    return null;
  }
  const service = new NowPlayingPushService({ config, workerUrl, apiKey });
  g[STARTED_KEY] = service;
  service.start();
  return service;
}
