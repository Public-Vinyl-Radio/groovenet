import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({ listAacFallbacks: vi.fn() }));
vi.mock("@/server/services/jobsApiService", () => ({ jobsApiService: service }));

import { GET } from "../route";

describe("GET /api/jobs/aac-fallbacks", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("lists the tracks that fell back", async () => {
    const tracks = [{ track_id: "t1", friend_id: 1, reason: "wrapper_signed_out", finished_at: 5 }];
    service.listAacFallbacks.mockResolvedValue(tracks);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tracks });
  });

  it("reports a failure", async () => {
    service.listAacFallbacks.mockRejectedValue(new Error("redis down"));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "redis down" });
  });

  it("falls back to a message for an error without one", async () => {
    service.listAacFallbacks.mockRejectedValue("");
    const res = await GET();
    expect(await res.json()).toEqual({ error: "Failed to list AAC fallbacks" });
  });
});
