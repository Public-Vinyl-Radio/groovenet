import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGenerate } = vi.hoisted(() => ({ mockGenerate: vi.fn() }));
vi.mock("@/server/services/albumMetadataAiService", () => ({
  generateAlbumMetadata: mockGenerate,
}));

import { POST } from "../route";
import { TrackMetadataError } from "@/server/services/trackMetadataAiService";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/providers/openai/album-metadata", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => mockGenerate.mockReset());

describe("POST /api/providers/openai/album-metadata", () => {
  it("accepts a request with the deprecated prompt and ignores it (#1588)", async () => {
    const result = { tracks: {}, usage: { model_calls: 1 } };
    mockGenerate.mockResolvedValue(result);
    const res = await post({ friend_id: "2", track_ids: ["a", "b"], prompt: "P" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    expect(mockGenerate).toHaveBeenCalledWith({ friendId: 2, trackIds: ["a", "b"] });
  });

  it("accepts a request without a prompt", async () => {
    mockGenerate.mockResolvedValue({ tracks: {} });
    const res = await post({ friend_id: 2, track_ids: ["a"] });
    expect(res.status).toBe(200);
    expect(mockGenerate).toHaveBeenCalledWith({ friendId: 2, trackIds: ["a"] });
  });

  it("rejects bad JSON and an invalid body", async () => {
    expect((await post("{")).status).toBe(400);
    expect((await post({ friend_id: 1, track_ids: [] })).status).toBe(400);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("maps service errors to their status, anything else to 500", async () => {
    mockGenerate.mockRejectedValueOnce(new TrackMetadataError("Tracks not found", 404));
    const missing = await post({ friend_id: 1, track_ids: ["a"] });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Tracks not found" });

    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGenerate.mockRejectedValueOnce(new Error("boom"));
    expect((await post({ friend_id: 1, track_ids: ["a"] })).status).toBe(500);
    spy.mockRestore();
  });
});
