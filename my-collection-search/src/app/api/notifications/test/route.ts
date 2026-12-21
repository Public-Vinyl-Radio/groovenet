import { NextResponse } from "next/server";
import { notificationTestRequestSchema, type NotificationTestResponse } from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import {
  enqueueNotification,
  notificationsEnabled,
} from "@/server/notifications/notificationService";
import { notificationRepository } from "@/server/repositories/notificationRepository";

export const runtime = "nodejs";

/** Where tapping the test banner goes: Settings, where Notifications is switched on. */
const TEST_DEEP_LINK = "groovenet://settings";

/**
 * POST /api/notifications/test — queue a `test` banner for the calling
 * profile's registered devices (#1577), so an owner can check delivery end to
 * end. Owner profile only. 202 with how many devices it is for, and whether
 * this server can deliver at all (`delivery: "off"` without `APNS_*`).
 */
export async function POST(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user?.is_owner) {
      return NextResponse.json({ error: "Owner profile required" }, { status: 403 });
    }
    const text = await request.text();
    const body = notificationTestRequestSchema.safeParse(text.trim() ? JSON.parse(text) : {});
    if (!body.success) {
      return NextResponse.json({ error: body.error.issues[0].message }, { status: 400 });
    }
    const targets = await notificationRepository.countTargets(user.id);
    const { id, created } = await enqueueNotification({
      userId: user.id,
      category: "test",
      title: body.data.title ?? "Groovenet",
      body: body.data.body ?? "Test notification",
      deepLink: TEST_DEEP_LINK,
    });
    const response: NotificationTestResponse = {
      notification_id: id,
      created,
      targets,
      delivery: notificationsEnabled() ? "apns" : "off",
    };
    return NextResponse.json(response, { status: 202 });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    console.error("[notifications] test failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Could not queue the test notification" }, { status: 500 });
  }
}
