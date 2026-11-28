import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({ start: vi.fn(), getRun: vi.fn() }));
vi.mock("@/server/services/albumAboutBackfillService", () => ({
  albumAboutBackfillService: service,
}));

import { POST } from "../route";
import { GET } from "../[runId]/route";

const run = {
  run_id: "r1",
  phase: "facts",
  total: 2,
  parsed: 0,
  unchanged: 0,
  missing_files: 0,
  failed: 0,
  with_credits: 0,
  with_companies: 0,
  with_notes: 0,
  reissue_format: 0,
  masters: { total: 0, fetched: 0, not_found: 0, failed: 0, skipped: null },
  errors: [],
  started_at: 1,
  updated_at: 1,
  complete: false,
};

const post = (body?: string) =>
  new Request("http://app/api/albums/about/backfill", { method: "POST", body });
const get = (runId: string) =>
  GET(new Request(`http://app/api/albums/about/backfill/${runId}`), {
    params: Promise.resolve({ runId }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  service.start.mockResolvedValue(run);
});

describe("POST /api/albums/about/backfill", () => {
  it("starts a run with no body, or with options", async () => {
    const res = await POST(post());
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ run_id: "r1", total: 2 });
    expect(service.start).toHaveBeenCalledWith({});
    await POST(post(JSON.stringify({ friend_id: 6, masters: false, master_limit: 5 })));
    expect(service.start).toHaveBeenLastCalledWith({
      friend_id: 6,
      masters: false,
      master_limit: 5,
    });
  });

  it("rejects bad JSON and invalid options", async () => {
    expect((await POST(post("{"))).status).toBe(400);
    expect((await POST(post(JSON.stringify({ friend_id: -1 })))).status).toBe(400);
    expect(service.start).not.toHaveBeenCalled();
  });

  it("reports a failure to start", async () => {
    service.start.mockRejectedValueOnce(new Error("redis down"));
    const res = await POST(post());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "redis down" });
    service.start.mockRejectedValueOnce("odd");
    expect((await POST(post())).status).toBe(500);
    service.start.mockRejectedValueOnce(new Error(""));
    expect(await (await POST(post())).json()).toEqual({ error: "Failed to start backfill" });
  });
});

describe("GET /api/albums/about/backfill/{runId}", () => {
  it("reads a run, 404s an unknown one and 500s a failure", async () => {
    service.getRun.mockResolvedValueOnce(run);
    expect(await (await get("r1")).json()).toMatchObject({ run_id: "r1" });
    service.getRun.mockResolvedValueOnce(null);
    expect((await get("x")).status).toBe(404);
    service.getRun.mockRejectedValueOnce(new Error("boom"));
    expect((await get("x")).status).toBe(500);
    service.getRun.mockRejectedValueOnce("odd");
    expect((await get("x")).status).toBe(500);
    service.getRun.mockRejectedValueOnce(new Error(""));
    expect(await (await get("x")).json()).toEqual({ error: "Failed to read backfill run" });
  });
});
