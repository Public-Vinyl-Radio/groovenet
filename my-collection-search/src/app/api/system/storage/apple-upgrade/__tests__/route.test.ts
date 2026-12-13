import { beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({ countCandidates: vi.fn(), queueAll: vi.fn() }));
vi.mock("@/server/services/appleUpgradeService", () => ({ appleUpgradeService: svc }));
const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/server", () => ({ analytics: { track } }));

import { GET, POST } from "../route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/system/storage/apple-upgrade", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/system/storage/apple-upgrade", () => {
  it("returns the counts", async () => {
    svc.countCandidates.mockResolvedValue({ candidates: 4, in_progress: 1 });
    const res = await GET();
    expect(await res.json()).toEqual({ candidates: 4, in_progress: 1 });
  });

  it("returns 500 when counting fails", async () => {
    svc.countCandidates.mockRejectedValue(new Error("db"));
    expect((await GET()).status).toBe(500);
  });
});

describe("POST /api/system/storage/apple-upgrade", () => {
  it("queues at most the limit and records only a count", async () => {
    svc.queueAll.mockResolvedValue({ queued: 2, skipped_in_progress: 0, job_ids: ["a", "b"] });
    const res = await post({ limit: 2 });
    expect(res.status).toBe(202);
    expect(svc.queueAll).toHaveBeenCalledWith(2);
    expect(track).toHaveBeenCalledWith(
      "apple_upgrade_queued",
      { track_id: null, track_count: 2, bulk: true },
      expect.anything(),
    );
  });

  it.each(["nope", {}, { limit: 0 }, { limit: 1.5 }, { limit: 10001 }])(
    "rejects a bad limit %#",
    async (body) => {
      expect((await post(body)).status).toBe(400);
      expect(svc.queueAll).not.toHaveBeenCalled();
    },
  );

  it("returns 500 when queueing fails", async () => {
    svc.queueAll.mockRejectedValue(new Error("redis"));
    expect((await post({ limit: 1 })).status).toBe(500);
  });
});
