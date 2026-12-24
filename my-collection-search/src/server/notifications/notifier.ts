import {
  ApnsClient,
  apnsProviderFor,
  type ApnsConfig,
  type ApnsEnvironment,
  type PushOutcome,
} from "@/server/push/apnsClient";
import {
  notificationRepository,
  type NotificationChannel,
} from "@/server/repositories/notificationRepository";

/**
 * Delivery behind one small interface (#1576), so a later channel (ntfy, a
 * webhook, Web Push, #1580) needs no change to the outbox or its triggers.
 */
export type BannerMessage = {
  id: string;
  category: string;
  title: string;
  body: string;
  deepLink: string | null;
  /** A passive banner may wait for a good moment and makes no sound. */
  passive?: boolean;
  /** Sent as `apns-collapse-id`: a banner with the same id replaces the one still on screen. */
  collapseId?: string;
};

/** What became of one send; `reason` is why it failed (Apple's status and reason), never an address. */
export type NotifierResult = { outcome: PushOutcome; reason?: string };

export interface Notifier {
  readonly channel: NotificationChannel;
  /** `drop`: the address is gone for good. Never throws; never logs the address. */
  send(
    address: string,
    message: BannerMessage,
    environment?: ApnsEnvironment | null,
  ): Promise<NotifierResult>;
  close(): void;
}

/** The APNs `alert` payload. `deep_link` and `notification_id` sit beside `aps` for the app. */
export function apnsAlertPayload(message: BannerMessage) {
  return {
    aps: {
      alert: { title: message.title, body: message.body },
      "thread-id": message.category,
      "interruption-level": message.passive ? "passive" : "active",
      ...(message.passive ? {} : { sound: "default" }),
    },
    category: message.category,
    notification_id: message.id,
    ...(message.deepLink ? { deep_link: message.deepLink } : {}),
  };
}

/** Banners over APNs, on the same JWT and HTTP/2 client as the lock-screen pushes (#1550). */
export class ApnsNotifier implements Notifier {
  readonly channel = "apns" as const;

  constructor(
    private readonly client: Pick<ApnsClient, "sendTo" | "close">,
    /** Stores the host that took a token whose environment was unknown (#1610). */
    private readonly remember: (address: string, environment: ApnsEnvironment) => Promise<void> = (
      address,
      environment,
    ) => notificationRepository.setTargetEnvironment(address, environment),
  ) {}

  static fromConfig(config: ApnsConfig): ApnsNotifier {
    // One provider token for the banners and the lock-screen pushes (#1616).
    return new ApnsNotifier(new ApnsClient(config, undefined, undefined, apnsProviderFor(config)));
  }

  async send(
    address: string,
    message: BannerMessage,
    environment: ApnsEnvironment | null = null,
  ): Promise<NotifierResult> {
    const result = await this.client.sendTo(
      address,
      apnsAlertPayload(message),
      { type: "alert", passive: message.passive, collapseId: message.collapseId },
      environment,
    );
    if (result.environment && !environment) {
      // Best effort: a failed write only means the next push learns it again.
      await this.remember(address, result.environment).catch(() => undefined);
    }
    return { outcome: result.outcome, ...(result.reason ? { reason: result.reason } : {}) };
  }

  close(): void {
    this.client.close();
  }
}
