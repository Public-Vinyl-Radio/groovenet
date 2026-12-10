import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getArtistBandcamp = vi.hoisted(() => vi.fn());
const getCurrentUser = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/services/artistBandcampService", () => ({ getArtistBandcamp }));
vi.mock("@/server/services/discogsExploreService", () => ({
  ExploreError: class ExploreError extends Error {
    constructor(
      readonly code: string,
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));

import { ExploreError } from "@/server/services/discogsExploreService";
import { GET } from "../[slug]/bandcamp/route";

const req = (query = "", headers: Record<string, string> = {}) =>
  new NextRequest(`http://app/api/artists/orchestre/bandcamp${query}`, { headers });
const ctx = { params: Promise.resolve({ slug: "orchestre" }) };
const MockError = ExploreError as unknown as new (
  code: string,
  message: string,
  status: number,
) => Error;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  getCurrentUser.mockResolvedValue({ id: "profile-1", is_owner: true });
  getArtistBandcamp.mockResolvedValue({ state: "ok", releases: [] });
});

describe("GET /api/artists/{slug}/bandcamp (#1430)", () => {
  it("answers the lookup for the owner, passing the query, the profile and the source", async () => {
    const response = await GET(req("?refresh=true&topic=Afrobeat"), ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "ok", releases: [] });
    expect(getArtistBandcamp).toHaveBeenCalledWith("orchestre", {
      refresh: true,
      topic: "Afrobeat",
      profileId: "profile-1",
      source: "genre_explore",
    });
  });

  it("takes the source from the calling client", async () => {
    await GET(req("", { "x-groovenet-client": "mcp" }), ctx);
    expect(getArtistBandcamp.mock.calls[0][1]).toMatchObject({ source: "mcp" });
    await GET(req("", { "x-groovenet-client": "cli" }), ctx);
    expect(getArtistBandcamp.mock.calls[1][1]).toMatchObject({ source: "cli" });
  });

  it("is owner only", async () => {
    getCurrentUser.mockResolvedValue({ id: "p2", is_owner: false });
    expect((await GET(req(), ctx)).status).toBe(403);
    getCurrentUser.mockResolvedValue(null);
    expect((await GET(req(), ctx)).status).toBe(403);
    expect(getArtistBandcamp).not.toHaveBeenCalled();
  });

  it("rejects a bad query, naming the field", async () => {
    const response = await GET(req("?refresh=maybe"), ctx);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/^refresh: /);
    const topic = await GET(req("?topic=%20"), ctx);
    expect(topic.status).toBe(400);
  });

  it("maps an ExploreError to its status and code", async () => {
    getArtistBandcamp.mockRejectedValue(new MockError("not_found", "No such artist", 404));
    const response = await GET(req(), ctx);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "No such artist", code: "not_found" });
  });

  it("answers 500 for anything else", async () => {
    getArtistBandcamp.mockRejectedValueOnce(new Error("db down"));
    const response = await GET(req(), ctx);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "db down" });
    getArtistBandcamp.mockRejectedValueOnce("weird");
    expect((await (await GET(req(), ctx)).json()).error).toBe("Unknown error");
  });
});
