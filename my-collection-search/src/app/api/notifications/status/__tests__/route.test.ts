import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../route";

const getCurrentUser = vi.hoisted(() => vi.fn());
const notificationsEnabled = vi.hoisted(() => vi.fn());
const currentApnsHealth = vi.hoisted(() => vi.fn());
const status = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/notifications/notificationService", () => ({ notificationsEnabled }));
vi.mock("@/server/push/apnsClient", () => ({ currentApnsHealth }));
vi.mock("@/server/repositories/notificationRepository", () => ({
  notificationRepository: { status },
}));

const request = () => new Request("http://localhost:3000/api/notifications/status");
const counts = {
  targets: { total: 2, sandbox: 1, production: 1, unknown: 0 },
  notifications: { sent: 3, retrying: 1, given_up: 0 },
  recent: [
    {
      id: "n1",
      category: "test",
      state: "retrying",
      attempts: 1,
      last_error: "1 target(s) failed: 403 InvalidProviderToken",
      created_at: "2026-12-24 10:00:00+00",
    },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  getCurrentUser.mockResolvedValue({ id: "u1", is_owner: true });
  notificationsEnabled.mockReturnValue(true);
  currentApnsHealth.mockReturnValue({ state: "ok" });
  status.mockResolvedValue(counts);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/notifications/status", () => {
  it("is owner only", async () => {
    getCurrentUser.mockResolvedValue({ id: "u2", is_owner: false });
    expect((await GET(request())).status).toBe(403);
    getCurrentUser.mockResolvedValue(null);
    expect((await GET(request())).status).toBe(403);
    expect(status).not.toHaveBeenCalled();
  });

  it("reports push, a healthy client, counts and the latest rows", async () => {
    vi.stubEnv("APNS_ENV", "production");
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      push: { enabled: true, environment: "production" },
      client: { state: "ok", reason: null, retry_at: null, failures: 0 },
      ...counts,
      notifications: { window_days: 7, sent: 3, retrying: 1, given_up: 0 },
    });
  });

  it("defaults to sandbox, and says idle when no client has started", async () => {
    vi.stubEnv("APNS_ENV", "");
    currentApnsHealth.mockReturnValue(null);
    const body = await (await GET(request())).json();
    expect(body.push.environment).toBe("sandbox");
    expect(body.client.state).toBe("idle");
  });

  it("is off with no environment when APNs is not configured", async () => {
    notificationsEnabled.mockReturnValue(false);
    expect((await (await GET(request())).json()).push).toEqual({
      enabled: false,
      environment: null,
    });
  });

  it("surfaces an unhealthy client with Apple's reason", async () => {
    currentApnsHealth.mockReturnValue({
      state: "unhealthy",
      reason: "403 InvalidProviderToken",
      retryAt: Date.parse("2026-12-24T10:05:00Z"),
      failures: 2,
    });
    expect((await (await GET(request())).json()).client).toEqual({
      state: "unhealthy",
      reason: "403 InvalidProviderToken",
      retry_at: "2026-12-24T10:05:00.000Z",
      failures: 2,
    });
  });

  it("answers 500 when the read fails", async () => {
    status.mockRejectedValue(new Error("db down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await GET(request())).status).toBe(500);
    status.mockRejectedValue("odd");
    expect((await GET(request())).status).toBe(500);
    err.mockRestore();
  });
});
