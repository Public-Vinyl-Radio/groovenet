import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/security/rateLimit", () => ({
  RATE_LIMIT_POLICIES: { paidApi: {} },
  withRateLimit: (_policy: unknown, handler: unknown) => handler,
}));
vi.mock("@/server/services/appleMusicCatalogService", () => ({
  generateAppleMusicDeveloperToken: () => "dev-token",
}));

import { POST } from "../route";

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/providers/apple-music/search", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

describe("POST /api/providers/apple-music/search", () => {
  afterEach(() => vi.restoreAllMocks());

  it("searches Apple Music and records one outbound line with the caller's source", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        results: {
          songs: {
            data: [{ id: "1", attributes: { name: "T", artistName: "A", url: "u", isrc: "X1" } }],
          },
        },
      }),
    );
    const res = await (POST as (r: Request) => Promise<Response>)(
      post({ title: "T", artist: "A", isrc: "x1" }, { "x-groovenet-client": "mcp" }),
    );
    expect((await res.json()).results).toHaveLength(1);
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({
      provider: "apple_music",
      op: "songs.search",
      source: "mcp",
      outcome: "ok",
    });
  });

  it("returns 500 when Apple answers with an error", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("no", { status: 429 }));
    const res = await (POST as (r: Request) => Promise<Response>)(post({ title: "T", album: "B" }));
    expect(res.status).toBe(500);
  });
});
