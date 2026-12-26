import { z } from "zod";

// Banner notifications for the iOS app (#1577, epic #1576). The test hook
// enqueues one banner for the calling household profile, so an owner can check
// delivery end to end (`groovenet notify test "hello"`).

export const NOTIFICATION_TITLE_MAX = 200;
export const NOTIFICATION_BODY_MAX = 1000;

export const notificationTestRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(NOTIFICATION_TITLE_MAX).optional().meta({
      description: 'The banner title. Omitted: "Groovenet"',
    }),
    body: z.string().trim().min(1).max(NOTIFICATION_BODY_MAX).optional().meta({
      description: 'The banner text. Omitted: "Test notification"',
    }),
  })
  .strict();

/**
 * `delivery` is `apns` when this server can send banners, `off` without
 * `APNS_*` (the row waits for a server that can). `targets` counts the
 * profile's registered devices; with none the banner is given up on.
 */
export const notificationTestResponseSchema = z.object({
  notification_id: z.string(),
  created: z.boolean(),
  targets: z.number().int().nonnegative(),
  delivery: z.enum(["apns", "off"]),
});

/**
 * Delivery state without SSH (#1616), owner only. `client` is the provider
 * token's health in the process that answered: `ok`, `unhealthy` (Apple refused
 * the token; sends pause until `retry_at`, with Apple's `reason`), or `idle`
 * (no client has started). Counts cover the last `window_days`. No device
 * tokens appear anywhere in it.
 */
export const notificationStatusResponseSchema = z.object({
  push: z.object({
    enabled: z.boolean(),
    environment: z.enum(["sandbox", "production"]).nullable().meta({
      description: "The APNs host for tokens with no environment; null when push is off",
    }),
  }),
  client: z.object({
    state: z.enum(["ok", "unhealthy", "idle"]),
    reason: z.string().nullable(),
    retry_at: z.string().nullable(),
    failures: z.number().int().nonnegative(),
  }),
  targets: z.object({
    total: z.number().int().nonnegative(),
    sandbox: z.number().int().nonnegative(),
    production: z.number().int().nonnegative(),
    unknown: z.number().int().nonnegative(),
  }),
  notifications: z.object({
    window_days: z.number().int().positive(),
    sent: z.number().int().nonnegative(),
    retrying: z.number().int().nonnegative(),
    given_up: z.number().int().nonnegative(),
  }),
  recent: z.array(
    z.object({
      id: z.string(),
      category: z.string(),
      state: z.enum(["sent", "retrying", "given_up"]),
      attempts: z.number().int().nonnegative(),
      last_error: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
});

// Categories (#1579). One registry, read by the API, the web and iOS Settings
// and the APNs payload builder. A new category is added here and nowhere else:
// it starts off (`default: false`) until a profile opts in, and shows up in
// every Settings screen from the API with no client change.

export type NotificationInterruptionLevel = "active" | "passive";

export type NotificationCategory = {
  id: string;
  label: string;
  description: string;
  /** Whether a profile that never chose gets this category. */
  default: boolean;
  /** `passive` is silent and may wait; `active` lights the screen. Nothing is time-sensitive. */
  interruptionLevel: NotificationInterruptionLevel;
  /** Listed in Settings with a switch. `test` is always on and not listed. */
  configurable: boolean;
  /** A later banner with the same dedupe key replaces an earlier one still on screen (`apns-collapse-id`). */
  collapsesByKey: boolean;
};

export const NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = [
  {
    id: "download_failed",
    label: "Failed downloads",
    description: "A download or its audio analysis failed, once per album.",
    default: true,
    interruptionLevel: "active",
    configurable: true,
    collapsesByKey: true,
  },
  {
    id: "wantlist_price",
    label: "Wantlist price hits",
    description: "A wanted record's lowest Discogs price is at or under its VG+ price.",
    default: true,
    interruptionLevel: "active",
    configurable: true,
    collapsesByKey: false,
  },
  {
    id: "album_of_the_day",
    label: "Album of the day",
    description:
      "Three records to play from your shelf, every morning. Picks start once this is on.",
    default: false,
    interruptionLevel: "passive",
    configurable: true,
    collapsesByKey: true,
  },
  {
    id: "test",
    label: "Test notifications",
    description: "Sent by `groovenet notify test`, to check delivery.",
    default: true,
    interruptionLevel: "passive",
    configurable: false,
    collapsesByKey: false,
  },
];

export const notificationCategory = (id: string): NotificationCategory | undefined =>
  NOTIFICATION_CATEGORIES.find((category) => category.id === id);

/** The categories Settings lists with a switch. */
export const configurableNotificationCategories = () =>
  NOTIFICATION_CATEGORIES.filter((category) => category.configurable);

/**
 * Whether a profile receives a category, given the rows it has stored. A
 * category it never chose follows the registry's default; a category the
 * registry doesn't know is off; `test` is always on.
 */
export function notificationCategoryEnabled(id: string, stored: Record<string, boolean>): boolean {
  const category = notificationCategory(id);
  if (!category) return false;
  if (!category.configurable) return true;
  return stored[id] ?? category.default;
}

export const notificationPreferenceSchema = z.object({
  category: z.string(),
  label: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  default: z.boolean(),
  notice: z.string().nullable().optional().meta({
    description:
      "Why the category can't deliver for this profile right now (album of the day without a library, #1695); absent or null when nothing is wrong",
  }),
});

/**
 * Whether this server can send banners at all: `APNS_*` is configured (#1656).
 * A server without it (every self-hosted install that isn't built for the
 * app's team) can't push, so clients skip the permission prompt and hide push
 * settings rather than offer something that can't work.
 */
export const notificationPushCapabilitySchema = z.object({
  available: z.boolean().meta({
    description: "True only when this server has APNs configured and can send banners",
  }),
});

export const notificationPreferencesResponseSchema = z.object({
  preferences: z.array(notificationPreferenceSchema),
  push: notificationPushCapabilitySchema,
});

export const notificationPreferencesUpdateSchema = z
  .object({
    preferences: z
      .array(z.object({ category: z.string().min(1).max(64), enabled: z.boolean() }).strict())
      .min(1)
      .max(50),
  })
  .strict();

/** The registry's configurable categories, with what `stored` says about each. */
export function notificationPreferenceList(stored: Record<string, boolean>) {
  return configurableNotificationCategories().map((category) => ({
    category: category.id,
    label: category.label,
    description: category.description,
    enabled: notificationCategoryEnabled(category.id, stored),
    default: category.default,
  }));
}

export type NotificationPushCapability = z.infer<typeof notificationPushCapabilitySchema>;
export type NotificationPreference = z.infer<typeof notificationPreferenceSchema>;
export type NotificationPreferencesResponse = z.infer<typeof notificationPreferencesResponseSchema>;
export type NotificationPreferencesUpdate = z.infer<typeof notificationPreferencesUpdateSchema>;
export type NotificationStatusResponse = z.infer<typeof notificationStatusResponseSchema>;
export type NotificationTestRequest = z.infer<typeof notificationTestRequestSchema>;
export type NotificationTestResponse = z.infer<typeof notificationTestResponseSchema>;

export const notificationJsonSchemas = {
  NotificationTestRequest: z.toJSONSchema(notificationTestRequestSchema, { io: "input" }),
  NotificationTestResponse: z.toJSONSchema(notificationTestResponseSchema),
  NotificationStatusResponse: z.toJSONSchema(notificationStatusResponseSchema),
  NotificationPreferencesResponse: z.toJSONSchema(notificationPreferencesResponseSchema),
  NotificationPreferencesUpdate: z.toJSONSchema(notificationPreferencesUpdateSchema, {
    io: "input",
  }),
};
