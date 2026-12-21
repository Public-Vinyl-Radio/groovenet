import { describe, expect, it } from "vitest";
import {
  NOTIFICATION_BODY_MAX,
  NOTIFICATION_TITLE_MAX,
  notificationJsonSchemas,
  notificationTestRequestSchema,
  notificationTestResponseSchema,
} from "./notifications.js";

describe("notification contracts (#1577)", () => {
  it("takes an optional, trimmed title and body", () => {
    expect(notificationTestRequestSchema.parse({})).toEqual({});
    expect(notificationTestRequestSchema.parse({ title: " Hi ", body: " there " })).toEqual({
      title: "Hi",
      body: "there",
    });
  });

  it("refuses blank, over-long or unknown fields", () => {
    for (const bad of [
      { title: "   " },
      { body: "" },
      { title: "x".repeat(NOTIFICATION_TITLE_MAX + 1) },
      { body: "x".repeat(NOTIFICATION_BODY_MAX + 1) },
      { title: "Hi", deep_link: "groovenet://home" },
    ]) {
      expect(notificationTestRequestSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("describes the response and publishes JSON schemas", () => {
    const response = { notification_id: "n1", created: true, targets: 1, delivery: "apns" };
    expect(notificationTestResponseSchema.parse(response)).toEqual(response);
    expect(
      notificationTestResponseSchema.safeParse({ ...response, delivery: "ntfy" }).success,
    ).toBe(false);
    expect(Object.keys(notificationJsonSchemas)).toEqual([
      "NotificationTestRequest",
      "NotificationTestResponse",
    ]);
  });
});
