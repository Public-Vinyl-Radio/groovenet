import { createHash } from "node:crypto";
import { notificationCategory, notificationCategoryEnabled } from "@groovenet/contracts";
import { readApnsConfig, redactTokens } from "@/server/push/apnsClient";
import {
  notificationRepository,
  type ClaimedNotification,
  type DeliveryResult,
  type DrainSummary,
  type NotificationChannel,
  type NotificationTarget,
} from "@/server/repositories/notificationRepository";
import { isDraining } from "@/server/services/drainState";
import { ApnsNotifier, type Notifier } from "./notifier";

/**
 * Banner notifications (#1577, epic #1576). Triggers call `enqueueNotification`,
 * which adds an outbox row; `NotificationDrainer` delivers it. Every app
 * process runs a drainer, both blue/green colours included (#1477): the
 * repository claims rows with FOR UPDATE SKIP LOCKED, so a row goes out once.
 *
 * Off, with no timer at all, unless APNs is configured (`APNS_*`). Rows still
 * queue meanwhile; they wait until a drainer runs.
 */

export const DRAIN_INTERVAL_MS = 10_000;
export const DRAIN_BATCH = 20;

const LIMITS = { category: 64, title: 200, body: 1000, deepLink: 2048, dedupeKey: 200 };
const CATEGORY = /^[a-z][a-z0-9_]{0,63}$/;

export type EnqueueNotificationInput = {
  userId: string;
  category: string;
  title: string;
  body: string;
  deepLink?: string | null;
  dedupeKey?: string | null;
};

type Repo = Pick<typeof notificationRepository, "enqueue" | "drain" | "getPreferences">;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * The one function every trigger calls. Returns the outbox row's id, and
 * `created: false` when a row with the same dedupe key is still waiting.
 * Over-long text is shortened; a category that isn't a lower-case slug throws.
 *
 * A category the profile has off (#1579) creates no row: `created: false`,
 * `skipped: true` and an empty id. Nothing is stored, so turning it back on
 * doesn't deliver a backlog.
 */
export async function enqueueNotification(
  input: EnqueueNotificationInput,
  repo: Pick<Repo, "enqueue" | "getPreferences"> = notificationRepository,
): Promise<{ id: string; created: boolean; skipped?: true }> {
  if (!CATEGORY.test(input.category)) {
    throw new Error(`Notification category must be a lower-case slug, not "${input.category}"`);
  }
  const title = clip(input.title.trim(), LIMITS.title);
  if (!title) throw new Error("A notification needs a title");
  const deepLink = input.deepLink?.trim() || null;
  if (deepLink && deepLink.length > LIMITS.deepLink) throw new Error("Deep link is too long");
  const dedupeKey = input.dedupeKey?.trim() || null;
  if (dedupeKey && dedupeKey.length > LIMITS.dedupeKey) throw new Error("Dedupe key is too long");
  const stored = await repo.getPreferences(input.userId);
  if (!notificationCategoryEnabled(input.category, stored)) {
    return { id: "", created: false, skipped: true };
  }
  const result = await repo.enqueue({
    userId: input.userId,
    category: input.category,
    title,
    body: clip(input.body.trim(), LIMITS.body),
    deepLink,
    dedupeKey,
  });
  // Deliver now rather than at the next tick, when this process runs a drainer.
  if (result.created) runningDrainer()?.kick();
  return result;
}

/** Whether this process can deliver banners: APNs is configured. */
export function notificationsEnabled(env: Record<string, string | undefined> = process.env) {
  return readApnsConfig(env) !== null;
}

/** APNs collapse ids may be at most 64 bytes; a longer key is hashed. */
export const COLLAPSE_ID_MAX_BYTES = 64;

/**
 * How the registry says a row is delivered (#1579): passive for a passive
 * category, and a collapse id (its dedupe key) for one whose banners replace
 * each other. An unregistered category is a plain active banner.
 */
export function bannerDelivery(notification: Pick<ClaimedNotification, "category" | "dedupe_key">) {
  const category = notificationCategory(notification.category);
  const key = notification.dedupe_key;
  const collapseId =
    category?.collapsesByKey && key
      ? Buffer.byteLength(key) <= COLLAPSE_ID_MAX_BYTES
        ? key
        : createHash("sha256").update(key).digest("hex")
      : undefined;
  return {
    ...(category?.interruptionLevel === "passive" ? { passive: true } : {}),
    ...(collapseId ? { collapseId } : {}),
  };
}

/** Apple's distinct reasons with counts, e.g. `403 InvalidProviderToken ×2; 429 TooManyRequests`. */
function describeReasons(reasons: ReadonlyMap<string, number>): string {
  return [...reasons]
    .map(([reason, count]) => (count > 1 ? `${reason} ×${count}` : reason))
    .join("; ");
}

/**
 * Sends one notification to every target of its profile. Sent when any target
 * took it; a dead address is dropped; a target with no notifier for its
 * channel is skipped. No targets at all is given up on at once: a banner that
 * arrives hours later, once a device registers, helps nobody.
 */
export async function deliver(
  notifiers: ReadonlyMap<NotificationChannel, Notifier>,
  notification: ClaimedNotification,
  targets: NotificationTarget[],
): Promise<DeliveryResult> {
  if (!targets.length) {
    return { outcome: "give_up", dropTargetIds: [], error: "No notification targets" };
  }
  const message = {
    id: notification.id,
    category: notification.category,
    title: notification.title,
    body: notification.body,
    deepLink: notification.deep_link,
    ...bannerDelivery(notification),
  };
  const dropTargetIds: string[] = [];
  let sent = 0;
  let failed = 0;
  const reasons = new Map<string, number>();
  for (const target of targets) {
    const notifier = notifiers.get(target.channel);
    if (!notifier) continue;
    const { outcome, reason } = await notifier.send(target.address, message, target.environment);
    if (outcome === "sent") sent++;
    else if (outcome === "drop") dropTargetIds.push(target.id);
    else {
      failed++;
      const why = reason ? redactTokens(reason) : "unknown error";
      reasons.set(why, (reasons.get(why) ?? 0) + 1);
    }
  }
  if (sent) return { outcome: "sent", dropTargetIds };
  if (failed) {
    return {
      outcome: "retry",
      dropTargetIds,
      error: `${failed} target(s) failed: ${describeReasons(reasons)}`,
    };
  }
  return { outcome: "give_up", dropTargetIds, error: "No reachable notification targets" };
}

export type NotificationDrainerDeps = {
  notifiers: Notifier[];
  repo?: Repo;
  draining?: () => boolean;
  intervalMs?: number;
  batch?: number;
};

export class NotificationDrainer {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<void> | null = null;
  private again = false;
  private readonly notifiers: Map<NotificationChannel, Notifier>;
  private readonly repo: Repo;

  constructor(private readonly deps: NotificationDrainerDeps) {
    this.notifiers = new Map(deps.notifiers.map((n) => [n.channel, n]));
    this.repo = deps.repo ?? notificationRepository;
  }

  start(): void {
    if (this.timer) return;
    this.kick();
    this.timer = setInterval(() => this.kick(), this.deps.intervalMs ?? DRAIN_INTERVAL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    for (const notifier of this.notifiers.values()) notifier.close();
  }

  /** Drains now; a kick during a run makes it go round once more. */
  kick(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.drainOnce();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** One pass: claim a batch, deliver it, and keep going while batches come back full. */
  async drainOnce(): Promise<DrainSummary | null> {
    if ((this.deps.draining ?? isDraining)()) return null;
    const batch = this.deps.batch ?? DRAIN_BATCH;
    const total: DrainSummary = { claimed: 0, sent: 0, retried: 0, failed: 0 };
    try {
      for (;;) {
        const summary = await this.repo.drain(batch, (row, targets) =>
          deliver(this.notifiers, row, targets).catch((error): DeliveryResult => ({
            outcome: "retry",
            dropTargetIds: [],
            error: redactTokens(error instanceof Error ? error.message : String(error)),
          })),
        );
        total.claimed += summary.claimed;
        total.sent += summary.sent;
        total.retried += summary.retried;
        total.failed += summary.failed;
        if (summary.claimed < batch) break;
      }
    } catch (error) {
      console.warn(
        `[notifications] drain failed: ${redactTokens(error instanceof Error ? error.message : String(error))}`,
      );
    }
    if (total.claimed) {
      console.info(
        `[notifications] ${total.sent} sent, ${total.retried} to retry, ${total.failed} given up`,
      );
    }
    return total;
  }
}

const STARTED_KEY = "__groovenetNotificationDrainer";
type Global = typeof globalThis & { [STARTED_KEY]?: NotificationDrainer };

function runningDrainer(): NotificationDrainer | undefined {
  return (globalThis as Global)[STARTED_KEY];
}

/** Starts this process's drainer once, when APNs is configured; otherwise no timer at all. */
export function startNotificationDrainer(
  env: Record<string, string | undefined> = process.env,
): NotificationDrainer | null {
  const g = globalThis as Global;
  if (g[STARTED_KEY]) return g[STARTED_KEY];
  const config = readApnsConfig(env);
  if (!config) return null;
  const drainer = new NotificationDrainer({ notifiers: [ApnsNotifier.fromConfig(config)] });
  g[STARTED_KEY] = drainer;
  drainer.start();
  console.info(
    `[notifications] delivering banners (APNs ${config.env} for targets with no environment)`,
  );
  return drainer;
}
