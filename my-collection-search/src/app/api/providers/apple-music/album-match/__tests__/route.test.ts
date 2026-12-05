import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockMatch } = vi.hoisted(() => ({ mockMatch: vi.fn() }));
vi.mock("@/server/services/appleMusicAlbumService", () => ({
  appleMusicAlbumService: { match: mockMatch },
}));

import { POST } from "../route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/providers/apple-music/album-match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const BODY = { artist: "A", album: "B", tracks: [{ track_id: "1", title: "T" }] };

beforeEach(() => mockMatch.mockReset());

describe("POST /api/providers/apple-music/album-match", () => {
  it("returns the service's matches", async () => {
    mockMatch.mockResolvedValue({ album: null, matches: [], tracks: [] });
    const res = await post(BODY);
    expect(res.status).toBe(200);
    expect(mockMatch).toHaveBeenCalledWith(BODY);
  });

  it("rejects bad JSON and an invalid body", async () => {
    expect((await post("{")).status).toBe(400);
    expect((await post({ artist: "A", album: "B", tracks: [] })).status).toBe(400);
  });

  it("answers 500 when Apple Music fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockMatch.mockRejectedValueOnce(new Error("Apple Music API 401"));
    expect((await post(BODY)).status).toBe(500);
    spy.mockRestore();
  });
});
