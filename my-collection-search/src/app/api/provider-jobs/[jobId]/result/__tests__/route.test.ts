import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({ record: vi.fn() }));
vi.mock("@/server/services/providerResultService", () => ({ providerResultService: service }));

import { POST } from "../route";

const result = (body: string) =>
  POST(new Request("http://x/api/provider-jobs/j1/result", { method: "POST", body }), {
    params: Promise.resolve({ jobId: "j1" }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/provider-jobs/{jobId}/result (#1677)", () => {
  it("records the result and says what became of the job", async () => {
    service.record.mockResolvedValue({ ok: true, response: { outcome: "completed" } });
    const res = await result('{"status":"completed","files":[]}');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: "completed" });
    expect(service.record).toHaveBeenCalledWith(
      "j1",
      { status: "completed", files: [] },
      expect.any(Request),
    );
  });

  it("maps a refusal to its status", async () => {
    service.record.mockResolvedValue({ ok: false, status: 409, error: "gone" });
    const res = await result("{}");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "gone" });
  });

  it("400 for a body that is not JSON, 500 when recording fails", async () => {
    expect((await result("nope")).status).toBe(400);
    service.record.mockRejectedValue(new Error("boom"));
    expect((await result("{}")).status).toBe(500);
  });
});
