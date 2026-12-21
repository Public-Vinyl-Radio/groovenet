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

export type NotificationTestRequest = z.infer<typeof notificationTestRequestSchema>;
export type NotificationTestResponse = z.infer<typeof notificationTestResponseSchema>;

export const notificationJsonSchemas = {
  NotificationTestRequest: z.toJSONSchema(notificationTestRequestSchema, { io: "input" }),
  NotificationTestResponse: z.toJSONSchema(notificationTestResponseSchema),
};
