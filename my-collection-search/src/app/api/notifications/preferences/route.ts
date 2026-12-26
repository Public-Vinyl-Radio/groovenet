import { NextResponse } from "next/server";
import {
  configurableNotificationCategories,
  notificationPreferenceList,
  notificationPreferencesUpdateSchema,
  type NotificationPreferencesResponse,
} from "@groovenet/contracts";
import { getCurrentUser } from "@/server/auth/currentUser";
import { albumOfTheDayNotice, CATEGORY } from "@/server/albumOfTheDay/albumOfTheDayService";
import { notificationsEnabled } from "@/server/notifications/notificationService";
import { notificationRepository } from "@/server/repositories/notificationRepository";

export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

async function listFor(userId: string) {
  const preferences = notificationPreferenceList(
    await notificationRepository.getPreferences(userId),
  );
  const response: NotificationPreferencesResponse = {
    preferences: await Promise.all(
      preferences.map(async (p) =>
        p.category === CATEGORY
          ? { ...p, notice: await albumOfTheDayNotice(userId, p.enabled) }
          : p,
      ),
    ),
    push: { available: notificationsEnabled() },
  };
  return NextResponse.json(response, { headers: noStore });
}

/**
 * GET /api/notifications/preferences: which banner categories the calling
 * profile receives (#1579). Works with the profile cookie (the web) and with a
 * household token (the iOS app), like the other notification routes. Every
 * configurable category is listed, with the registry's label and description.
 * `push.available` says whether this server can send banners at all (#1656),
 * so the iOS app can skip the permission prompt when it can't.
 */
export async function GET(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) return NextResponse.json({ error: "Profile required" }, { status: 401 });
    return await listFor(user.id);
  } catch (error) {
    console.error(
      "[notifications] preferences read failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json({ error: "Could not read notification preferences" }, { status: 500 });
  }
}

/**
 * PUT /api/notifications/preferences: switch categories on or off for the
 * calling profile. Only the categories named change; the response is the full
 * list. A category that isn't configurable (`test`, or unknown) is a 400.
 */
export async function PUT(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) return NextResponse.json({ error: "Profile required" }, { status: 401 });
    const body = notificationPreferencesUpdateSchema.safeParse(await request.json());
    if (!body.success) {
      return NextResponse.json({ error: body.error.issues[0].message }, { status: 400 });
    }
    const known = new Set(configurableNotificationCategories().map((c) => c.id));
    const unknown = body.data.preferences.find((p) => !known.has(p.category));
    if (unknown) {
      return NextResponse.json(
        { error: `Unknown notification category: ${unknown.category}` },
        { status: 400 },
      );
    }
    await notificationRepository.setPreferences(user.id, body.data.preferences);
    return await listFor(user.id);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    console.error(
      "[notifications] preferences update failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json({ error: "Could not save notification preferences" }, { status: 500 });
  }
}
