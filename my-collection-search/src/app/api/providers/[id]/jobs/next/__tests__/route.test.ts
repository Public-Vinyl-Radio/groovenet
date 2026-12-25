import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({ claim: vi.fn() }));
vi.mock("@/server/services/providerJobService", () => ({ providerJobService: queue }));

import { POST } from "../route";

const next = (id: string, query = "") =>
  POST(new Request(`http://x/api/providers/${id}/jobs/next${query}`, { method: "POST" }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/providers/{id}/jobs/next (#1677)", () => {
  it("answers with the leased job", async () => {
    queue.claim.mockResolvedValue({ job_id: "j1" });
    const res = await next("apple-music", "?wait=3");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ job_id: "j1" });
    expect(queue.claim).toHaveBeenCalledWith("apple-music", 3);
  });

  it("waits the longest allowed by default, and answers 204 for nothing", async () => {
    queue.claim.mockResolvedValue(null);
    const res = await next("apple-music");
    expect(res.status).toBe(204);
    expect(queue.claim).toHaveBeenCalledWith("apple-music", 15);
  });

  it("rejects a bad id and a wait outside 0–15", async () => {
    expect((await next("Not_Valid")).status).toBe(400);
    for (const wait of ["-1", "16", "x", "1.5"]) {
      expect((await next("apple-music", `?wait=${wait}`)).status).toBe(400);
    }
    expect(queue.claim).not.toHaveBeenCalled();
  });

  it("answers 500 when the queue cannot be read", async () => {
    queue.claim.mockRejectedValue(new Error("redis"));
    expect((await next("apple-music", "?wait=0")).status).toBe(500);
  });
});
