import { describe, expect, it } from "vitest";
import {
  NOTIFICATION_BODY_MAX,
  NOTIFICATION_TITLE_MAX,
  NOTIFICATION_CATEGORIES,
  configurableNotificationCategories,
  notificationCategory,
  notificationCategoryEnabled,
  notificationJsonSchemas,
  notificationPreferenceList,
  notificationPreferencesResponseSchema,
  notificationPreferencesUpdateSchema,
  notificationStatusResponseSchema,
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
      "NotificationStatusResponse",
      "NotificationPreferencesResponse",
      "NotificationPreferencesUpdate",
    ]);
  });
});

describe("notification categories (#1579)", () => {
  it("lists every category once, with a slug id", () => {
    const ids = NOTIFICATION_CATEGORIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
  });

  it("is on by default for the shipped categories and never time-sensitive", () => {
    expect(configurableNotificationCategories().map((c) => c.id)).toEqual([
      "download_failed",
      "wantlist_price",
      "album_of_the_day",
    ]);
    // A later category starts off until the profile opts in (#1627).
    expect(notificationCategory("album_of_the_day")).toMatchObject({
      default: false,
      interruptionLevel: "passive",
      collapsesByKey: true,
    });
    expect(notificationCategoryEnabled("album_of_the_day", {})).toBe(false);
    expect(notificationCategoryEnabled("album_of_the_day", { album_of_the_day: true })).toBe(true);
    expect(notificationCategory("download_failed")).toMatchObject({
      default: true,
      interruptionLevel: "active",
      collapsesByKey: true,
    });
    expect(notificationCategory("test")?.interruptionLevel).toBe("passive");
    expect(notificationCategory("nope")).toBeUndefined();
    for (const c of NOTIFICATION_CATEGORIES) {
      expect(["active", "passive"]).toContain(c.interruptionLevel);
    }
  });

  it("resolves a category from what the profile stored", () => {
    expect(notificationCategoryEnabled("download_failed", {})).toBe(true);
    expect(notificationCategoryEnabled("download_failed", { download_failed: false })).toBe(false);
    expect(notificationCategoryEnabled("wantlist_price", { download_failed: false })).toBe(true);
    // `test` ignores a stored row; an unknown category is off.
    expect(notificationCategoryEnabled("test", { test: false })).toBe(true);
    expect(notificationCategoryEnabled("future", { future: true })).toBe(false);
  });

  it("lists the configurable categories with their state", () => {
    expect(notificationPreferenceList({ wantlist_price: false })).toEqual([
      expect.objectContaining({ category: "download_failed", enabled: true, default: true }),
      expect.objectContaining({
        category: "wantlist_price",
        enabled: false,
        label: "Wantlist price hits",
      }),
      expect.objectContaining({ category: "album_of_the_day", enabled: false, default: false }),
    ]);
  });

  it("reports whether the server can push, and refuses a response without it (#1656)", () => {
    const body = { preferences: [], push: { available: false } };
    expect(notificationPreferencesResponseSchema.parse(body)).toEqual(body);
    expect(notificationPreferencesResponseSchema.safeParse({ preferences: [] }).success).toBe(
      false,
    );
    expect(
      notificationPreferencesResponseSchema.safeParse({ preferences: [], push: {} }).success,
    ).toBe(false);
  });

  it("accepts a non-empty update and refuses anything else", () => {
    const ok = { preferences: [{ category: "download_failed", enabled: false }] };
    expect(notificationPreferencesUpdateSchema.parse(ok)).toEqual(ok);
    for (const bad of [
      {},
      { preferences: [] },
      { preferences: [{ category: "", enabled: true }] },
      { preferences: [{ category: "x", enabled: "yes" }] },
      { preferences: [{ category: "x", enabled: true, extra: 1 }] },
      { preferences: [{ category: "x", enabled: true }], extra: 1 },
    ]) {
      expect(notificationPreferencesUpdateSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("notification status contract (#1616)", () => {
  const status = {
    push: { enabled: true, environment: "production" },
    client: { state: "unhealthy", reason: "403 InvalidProviderToken", retry_at: "t", failures: 2 },
    targets: { total: 1, sandbox: 0, production: 1, unknown: 0 },
    notifications: { window_days: 7, sent: 0, retrying: 1, given_up: 0 },
    recent: [
      {
        id: "n1",
        category: "test",
        state: "retrying",
        attempts: 1,
        last_error: null,
        created_at: "t",
      },
    ],
  };

  it("accepts a status and refuses an unknown state", () => {
    expect(notificationStatusResponseSchema.safeParse(status).success).toBe(true);
    expect(
      notificationStatusResponseSchema.safeParse({
        ...status,
        client: { ...status.client, state: "broken" },
      }).success,
    ).toBe(false);
  });
});
