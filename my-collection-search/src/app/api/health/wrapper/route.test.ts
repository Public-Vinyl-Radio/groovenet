import { beforeEach, describe, expect, it, vi } from "vitest";

// A plain function rather than a spy: a throwing spy failed this test even though the route caught it.
const state = vi.hoisted(() => ({ session: null as unknown, failure: null as Error | null }));
vi.mock("@/server/services/wrapperSessionService", () => ({
  readWrapperSession: async () => {
    if (state.failure) throw state.failure;
    return state.session;
  },
}));
const read = {
  mockReset: () => {
    state.session = null;
    state.failure = null;
  },
  mockResolvedValue: (value: unknown) => {
    state.session = value;
  },
};

import { GET } from "./route";

const at = "2026-12-05T20:00:00.000Z";

describe("GET /api/health/wrapper", () => {
  beforeEach(() => read.mockReset());

  it("is healthy and says so when no wrapper is configured", async () => {
    read.mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ healthy: true, configured: false });
  });

  it("returns 200 when signed in", async () => {
    read.mockResolvedValue({ state: "signed_in", checked_at: at });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      healthy: true,
      configured: true,
      state: "signed_in",
      checked_at: at,
    });
  });

  it("returns 503 when signed out", async () => {
    read.mockResolvedValue({ state: "signed_out", checked_at: at });
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      healthy: false,
      state: "signed_out",
      reason: "wrapper-signed-out",
    });
  });

  it("returns 503 when the wrapper is unreachable", async () => {
    read.mockResolvedValue({ state: "unreachable", checked_at: at });
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ reason: "wrapper-unreachable" });
  });

  it("stays 200 when the worker stopped reporting, without a time it never had", async () => {
    read.mockResolvedValue({ state: "unknown" });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ healthy: true, configured: true, state: "unknown" });
  });

  it("returns 503 when the status cannot be read", async () => {
    state.failure = new Error("redis down");
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ reason: "status-unavailable" });
  });
});
