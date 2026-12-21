import { ApnsClient, type ApnsConfig, type PushOutcome } from "@/server/push/apnsClient";
import type { NotificationChannel } from "@/server/repositories/notificationRepository";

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

export interface Notifier {
  readonly channel: NotificationChannel;
  /** `drop`: the address is gone for good. Never throws; never logs the address. */
  send(address: string, message: BannerMessage): Promise<PushOutcome>;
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

  constructor(private readonly client: Pick<ApnsClient, "send" | "close">) {}

  static fromConfig(config: ApnsConfig): ApnsNotifier {
    return new ApnsNotifier(new ApnsClient(config));
  }

  send(address: string, message: BannerMessage): Promise<PushOutcome> {
    return this.client.send(address, apnsAlertPayload(message), {
      type: "alert",
      passive: message.passive,
      collapseId: message.collapseId,
    });
  }

  close(): void {
    this.client.close();
  }
}
