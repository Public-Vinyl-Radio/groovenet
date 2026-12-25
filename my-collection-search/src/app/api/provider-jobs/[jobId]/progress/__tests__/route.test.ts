import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({ get: vi.fn(), renew: vi.fn() }));
const jobs = vi.hoisted(() => ({ updateJob: vi.fn() }));
vi.mock("@/server/services/providerJobService", () => ({ providerJobService: queue }));
vi.mock("@/server/services/redisJobService", () => ({ redisJobService: jobs }));

import { POST } from "../route";

const report = (body: string) =>
  POST(new Request("http://x/api/provider-jobs/j1/progress", { method: "POST", body }), {
    params: Promise.resolve({ jobId: "j1" }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  queue.get.mockResolvedValue({});
  queue.renew.mockResolvedValue({ expiresAt: Date.parse("2026-12-24T12:00:00.000Z") });
});

describe("POST /api/provider-jobs/{jobId}/progress (#1677)", () => {
  it("renews the lease and records progress, stage and log lines", async () => {
    const res = await report('{"progress":42.6,"stage":"decrypting","log":["a"]}');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ lease_expires_at: "2026-12-24T12:00:00.000Z" });
    expect(jobs.updateJob).toHaveBeenCalledWith(
      "j1",
      { status: "processing", progress: 43, stage: "decrypting" },
      { logs: ["a"] },
    );
  });

  it("records bare progress", async () => {
    await report('{"progress":5}');
    expect(jobs.updateJob).toHaveBeenCalledWith(
      "j1",
      { status: "processing", progress: 5 },
      { logs: undefined },
    );
  });

  it("400 for a body that is not JSON or not progress", async () => {
    expect((await report("nope")).status).toBe(400);
    const res = await report('{"progress":101}');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("progress");
    expect((await report("[]")).status).toBe(400);
  });

  it("404 for an unknown job, and 409 once the lease is gone", async () => {
    queue.get.mockResolvedValueOnce(null);
    expect((await report('{"progress":1}')).status).toBe(404);
    queue.renew.mockResolvedValueOnce(null);
    expect((await report('{"progress":1}')).status).toBe(409);
    expect(jobs.updateJob).not.toHaveBeenCalled();
  });

  it("500 when Redis fails", async () => {
    queue.get.mockRejectedValue(new Error("redis"));
    expect((await report('{"progress":1}')).status).toBe(500);
  });
});
