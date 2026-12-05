import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/security/rateLimit", () => ({
  RATE_LIMIT_POLICIES: { paidApi: {} },
  withRateLimit: (_policy: unknown, handler: unknown) => handler,
}));

import { POST } from "./route";

const post = (body: unknown) =>
  (POST as unknown as (req: Request) => Promise<Response>)({
    json: async () => body,
  } as Request);

const search = {
  items: [
    {
      id: { videoId: "v1" },
      snippet: {
        title: "Planet Rock",
        channelTitle: "Afrika Bambaataa - Topic",
        description:
          "Provided to YouTube by Tommy Boy\n\nPlanet Rock · Afrika Bambaataa\n\nPlanet Rock - The Album\n\n℗ 1986",
        thumbnails: { default: { url: "https://i/v1.jpg" } },
      },
    },
    { id: { videoId: "v2" }, snippet: { title: "Live &amp; Loud", channelTitle: "Fan &#39;99" } },
  ],
};
const json = (data: unknown, ok = true) => ({ ok, json: async () => data });

describe("POST /api/providers/youtube/music-search", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("YOUTUBE_API_KEY", "key");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns album and duration, with one search call and one videos call", async () => {
    fetchMock.mockResolvedValueOnce(json(search)).mockResolvedValueOnce(
      json({
        items: [
          { id: "v1", contentDetails: { duration: "PT4M13S" } },
          { id: "v2", contentDetails: { duration: "P0D" } },
        ],
      }),
    );
    const res = await post({ title: "Planet Rock", artist: "Afrika" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain("/videos?part=contentDetails&id=v1,v2");
    expect((await res.json()).results).toEqual([
      {
        id: "v1",
        title: "Planet Rock",
        url: "https://www.youtube.com/watch?v=v1",
        channel: "Afrika Bambaataa - Topic",
        thumbnail: "https://i/v1.jpg",
        album: "Planet Rock - The Album",
        duration: 253,
      },
      {
        id: "v2",
        title: "Live & Loud",
        url: "https://www.youtube.com/watch?v=v2",
        channel: "Fan '99",
      },
    ]);
  });

  it.each([
    ["a failing status", () => fetchMock.mockResolvedValueOnce(json({}, false))],
    ["a network error", () => fetchMock.mockRejectedValueOnce(new Error("down"))],
  ])("still returns results when the duration call has %s", async (_name, arrange) => {
    fetchMock.mockResolvedValueOnce(json(search));
    arrange();
    const res = await post({ title: "x" });
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results).toHaveLength(2);
    expect(results[0].duration).toBeUndefined();
  });

  it("skips the duration call when nothing was found", async () => {
    fetchMock.mockResolvedValueOnce(json({}));
    expect((await (await post({ title: "x" })).json()).results).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("copes with a duration response without items", async () => {
    fetchMock.mockResolvedValueOnce(json(search)).mockResolvedValueOnce(json({}));
    expect((await (await post({ title: "x" })).json()).results).toHaveLength(2);
  });

  it("ignores malformed duration items", async () => {
    fetchMock
      .mockResolvedValueOnce(json(search))
      .mockResolvedValueOnce(json({ items: [null, { contentDetails: { duration: "PT1M" } }] }));
    expect((await (await post({ title: "x" })).json()).results[0].duration).toBeUndefined();
  });

  it("reports a missing key and a failed search", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    expect((await post({ title: "x" })).status).toBe(500);
    vi.stubEnv("YOUTUBE_API_KEY", "key");
    fetchMock.mockRejectedValueOnce(new Error("boom"));
    expect((await post({ title: "x" })).status).toBe(500);
  });
});
