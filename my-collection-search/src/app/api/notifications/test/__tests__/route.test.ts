import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../route";

const getCurrentUser = vi.hoisted(() => vi.fn());
const enqueueNotification = vi.hoisted(() => vi.fn());
const notificationsEnabled = vi.hoisted(() => vi.fn());
const countTargets = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/notifications/notificationService", () => ({
  enqueueNotification,
  notificationsEnabled,
}));
vi.mock("@/server/repositories/notificationRepository", () => ({
  notificationRepository: { countTargets },
}));

const owner = { id: "user-1", name: "Adam", is_owner: true };
const request = (body?: unknown) =>
  new Request("http://localhost:3000/api/notifications/test", {
    method: "POST",
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  getCurrentUser.mockResolvedValue(owner);
  enqueueNotification.mockResolvedValue({ id: "n1", created: true });
  notificationsEnabled.mockReturnValue(true);
  countTargets.mockResolvedValue(1);
});

describe("POST /api/notifications/test", () => {
  it("queues a test banner with defaults for the caller's profile", async () => {
    const res = await POST(request());
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({
      notification_id: "n1",
      created: true,
      targets: 1,
      delivery: "apns",
    });
    expect(countTargets).toHaveBeenCalledWith("user-1");
    expect(enqueueNotification).toHaveBeenCalledWith({
      userId: "user-1",
      category: "test",
      title: "Groovenet",
      body: "Test notification",
      deepLink: "groovenet://settings",
    });
  });

  it("takes a title and body, and says when delivery is off", async () => {
    notificationsEnabled.mockReturnValue(false);
    countTargets.mockResolvedValue(0);
    const res = await POST(request({ title: "Hi", body: "hello" }));
    expect(await res.json()).toMatchObject({ targets: 0, delivery: "off" });
    expect(enqueueNotification.mock.calls[0][0]).toMatchObject({ title: "Hi", body: "hello" });
  });

  it("is for the owner profile only", async () => {
    getCurrentUser.mockResolvedValueOnce({ ...owner, is_owner: false });
    expect((await POST(request())).status).toBe(403);
    getCurrentUser.mockResolvedValueOnce(null);
    expect((await POST(request())).status).toBe(403);
    expect(enqueueNotification).not.toHaveBeenCalled();
  });

  it("refuses a bad body", async () => {
    expect((await POST(request({ title: "" }))).status).toBe(400);
    const res = await POST(request("{"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON body" });
  });

  it("answers 500 when queueing fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    enqueueNotification.mockRejectedValueOnce(new Error("db down"));
    expect((await POST(request())).status).toBe(500);
    enqueueNotification.mockRejectedValueOnce("odd");
    expect((await POST(request())).status).toBe(500);
    error.mockRestore();
  });
});
