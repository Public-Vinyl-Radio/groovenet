import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockApply } = vi.hoisted(() => ({ mockApply: vi.fn() }));
vi.mock("@/server/services/trackUpdateService", () => ({ applyTrackUpdate: mockApply }));

import { PATCH } from "../route";

const patch = (body: unknown) =>
  PATCH(
    new Request("http://localhost/api/tracks/bulk", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => mockApply.mockReset());

describe("PATCH /api/tracks/bulk", () => {
  it("applies each body in order and reports each outcome", async () => {
    mockApply
      .mockResolvedValueOnce({ status: 200, body: { track_id: "a", friend_id: 1, notes: "x" } })
      .mockResolvedValueOnce({ status: 400, body: { error: "Unknown genre: Foo" } })
      .mockResolvedValueOnce({ status: 500, body: {} });
    const res = await patch({
      tracks: [
        { track_id: "a", friend_id: 1, notes: "x" },
        { track_id: "b", friend_id: 1, genres: ["Foo"] },
        { track_id: "c", friend_id: 1 },
      ],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        {
          track_id: "a",
          friend_id: 1,
          status: 200,
          track: { track_id: "a", friend_id: 1, notes: "x" },
        },
        { track_id: "b", friend_id: 1, status: 400, error: "Unknown genre: Foo" },
        { track_id: "c", friend_id: 1, status: 500, error: "HTTP 500" },
      ],
      saved: 1,
      failed: 2,
    });
    expect(mockApply.mock.calls[1][0]).toEqual({ track_id: "b", friend_id: 1, genres: ["Foo"] });
  });

  it("rejects bad JSON and an empty batch", async () => {
    expect((await patch("{")).status).toBe(400);
    expect((await patch({ tracks: [] })).status).toBe(400);
    expect(mockApply).not.toHaveBeenCalled();
  });
});
