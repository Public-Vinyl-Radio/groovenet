import { beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({ queueTrack: vi.fn() }));
vi.mock("@/server/services/appleUpgradeService", async () => {
  const actual = await vi.importActual<typeof import("@/server/services/appleUpgradeService")>(
    "@/server/services/appleUpgradeService",
  );
  return { ...actual, appleUpgradeService: svc };
});
const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/server", () => ({ analytics: { track } }));

import { AppleUpgradeError } from "@/server/services/appleUpgradeService";
import { POST } from "../route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/tracks/apple-upgrade", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/tracks/apple-upgrade", () => {
  it("queues the job and records ids and counts only", async () => {
    svc.queueTrack.mockResolvedValue("j1");
    const res = await post({ track_id: "t1", friend_id: 2 });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ job_id: "j1" });
    expect(track).toHaveBeenCalledWith(
      "apple_upgrade_queued",
      { track_id: "t1", track_count: 1, bulk: false },
      expect.anything(),
    );
  });

  it.each(["not json", { track_id: "t1" }, { track_id: "", friend_id: 1 }])(
    "rejects a bad body %#",
    async (body) => {
      expect((await post(body)).status).toBe(400);
      expect(svc.queueTrack).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["not_found", 404],
    ["not_eligible", 409],
    ["in_progress", 409],
  ] as const)("maps %s to %i", async (code, status) => {
    svc.queueTrack.mockRejectedValue(new AppleUpgradeError(code, "nope"));
    const res = await post({ track_id: "t1", friend_id: 2 });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: "nope" });
    expect(track).not.toHaveBeenCalled();
  });

  it("returns 500 on an unexpected failure", async () => {
    svc.queueTrack.mockRejectedValue(new Error("redis down"));
    expect((await post({ track_id: "t1", friend_id: 2 })).status).toBe(500);
  });
});
