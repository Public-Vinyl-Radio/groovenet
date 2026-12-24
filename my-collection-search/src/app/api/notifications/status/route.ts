import { NextResponse } from "next/server";
import type { NotificationStatusResponse } from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { notificationsEnabled } from "@/server/notifications/notificationService";
import { currentApnsHealth } from "@/server/push/apnsClient";
import { notificationRepository } from "@/server/repositories/notificationRepository";

export const runtime = "nodejs";

const WINDOW_DAYS = 7;

/**
 * GET /api/notifications/status — banner delivery state without SSH (#1616):
 * whether push is on, the provider token's health, device and notification
 * counts, and the latest notifications with Apple's reason. Owner profile only.
 * Holds no device token and none of the APNs settings.
 */
export async function GET(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user?.is_owner) {
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    }
    const enabled = notificationsEnabled();
    const health = currentApnsHealth();
    const { targets, notifications, recent } = await notificationRepository.status(WINDOW_DAYS);
    const response: NotificationStatusResponse = {
      push: {
        enabled,
        environment: enabled
          ? process.env.APNS_ENV?.trim() === "production"
            ? "production"
            : "sandbox"
          : null,
      },
      client:
        health?.state === "unhealthy"
          ? {
              state: "unhealthy",
              reason: health.reason,
              retry_at: new Date(health.retryAt).toISOString(),
              failures: health.failures,
            }
          : { state: health ? "ok" : "idle", reason: null, retry_at: null, failures: 0 },
      targets,
      notifications: { window_days: WINDOW_DAYS, ...notifications },
      recent,
    };
    return NextResponse.json(response, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[notifications] status failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Could not read notification status" }, { status: 500 });
  }
}
