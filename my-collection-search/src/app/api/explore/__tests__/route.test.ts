import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const service = vi.hoisted(() => ({
  readExplore: vi.fn(),
  startBuild: vi.fn(),
  exploreNow: vi.fn(),
  wantReleaseFor: vi.fn(),
}));
const getCurrentUser = vi.hoisted(() => vi.fn());
const hasDiscogsToken = vi.hoisted(() => vi.fn());
const addToWantlist = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/services/discogsApiClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/discogsApiClient")>()),
  hasDiscogsToken,
}));
vi.mock("@/server/services/wantlistWriteService", () => ({ addToWantlist }));
vi.mock("@/server/services/exploreGenreService", () => service);

import { ExploreError } from "@/server/services/discogsExploreService";
import { GET, POST } from "../route";
import { POST as want } from "../want/route";

const get = (query: string) => GET(new NextRequest(`http://app/api/explore${query}`));
const post = (
  handler: typeof POST,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  handler(
    new NextRequest(`http://app${path}`, {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

const response = { topic: "Afrobeat", state: "ready", picks: [] };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  getCurrentUser.mockResolvedValue({ id: "owner", is_owner: true });
  hasDiscogsToken.mockReturnValue(true);
});

describe("GET /api/explore (#1438)", () => {
  it("reads the cached result for a genre, with paging", async () => {
    service.readExplore.mockResolvedValue(response);
    const res = await get("?genre=afrobeat&limit=12&offset=24");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(response);
    expect(service.readExplore).toHaveBeenCalledWith(
      { genre: "afrobeat", style: undefined },
      { profileId: "owner", limit: 12, offset: 24 },
    );
  });

  it("needs the owner profile, then a token, then one topic", async () => {
    getCurrentUser.mockResolvedValueOnce({ id: "guest", is_owner: false });
    expect((await get("?genre=afrobeat")).status).toBe(403);
    hasDiscogsToken.mockReturnValueOnce(false);
    const noToken = await get("?genre=afrobeat");
    expect(noToken.status).toBe(409);
    expect((await noToken.json()).code).toBe("no_token");
    const both = await get("?genre=a&style=b");
    expect(both.status).toBe(400);
    expect((await both.json()).error).toBe("Give genre or style, not both");
    expect((await get("?genre=a&limit=0")).status).toBe(400);
    expect(service.readExplore).not.toHaveBeenCalled();
  });

  it("maps an ExploreError to its status, and anything else to 500", async () => {
    service.readExplore.mockRejectedValueOnce(new ExploreError("not_found", "No genre"));
    expect((await get("?genre=nope")).status).toBe(404);
    service.readExplore.mockRejectedValueOnce(new Error("boom"));
    const res = await get("?style=Afrobeat");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("boom");
    service.readExplore.mockRejectedValueOnce("odd");
    expect((await (await get("?style=Afrobeat")).json()).error).toBe("Unknown error");
  });
});

describe("POST /api/explore (#1438)", () => {
  it("starts a build and answers 202 with the current state", async () => {
    service.startBuild.mockResolvedValue({ done: Promise.reject(new Error("later")) });
    service.readExplore.mockResolvedValue({ ...response, building: { phase: "taste" } });
    const res = await post(POST, "/api/explore", { genre: "afrobeat", request_cap: 20 });
    expect(res.status).toBe(202);
    expect(service.startBuild).toHaveBeenCalledWith(
      { genre: "afrobeat", style: undefined },
      { profileId: "owner", requestCap: 20 },
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(console.error).toHaveBeenCalledWith("[Explore API] Build failed:", expect.any(Error));
  });

  it("with wait, builds as needed and logs as the calling client", async () => {
    service.exploreNow.mockResolvedValue(response);
    const res = await post(
      POST,
      "/api/explore",
      { style: "Afrobeat", wait: true, refresh: true, limit: 5 },
      { "X-Groovenet-Client": "mcp" },
    );
    expect(res.status).toBe(200);
    expect(service.exploreNow).toHaveBeenCalledWith(
      { genre: undefined, style: "Afrobeat" },
      {
        profileId: "owner",
        limit: 5,
        offset: undefined,
        refresh: true,
        requestCap: undefined,
        source: "mcp",
      },
    );
  });

  it("refuses bad JSON and unknown fields", async () => {
    expect((await post(POST, "/api/explore", "{")).status).toBe(400);
    expect((await post(POST, "/api/explore", { genre: "a", nope: 1 })).status).toBe(400);
  });
});

describe("POST /api/explore/want (#1438)", () => {
  const ok = { outcome: "added", release_id: "1010", ownership: "wanted", error: null };

  it("wants the pick's release under its topic", async () => {
    service.wantReleaseFor.mockResolvedValue(1010);
    addToWantlist.mockResolvedValue({ kind: "ok", response: ok });
    const res = await post(want, "/api/explore/want", { topic: "Afrobeat", master_id: 101 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(ok);
    expect(service.wantReleaseFor).toHaveBeenCalledWith({ topic: "Afrobeat", master_id: 101 });
    expect(addToWantlist).toHaveBeenCalledWith("1010", {
      topic: "Afrobeat",
      source: "genre_explore",
      profileId: "owner",
    });
  });

  it("answers like POST /api/wantlist for each outcome", async () => {
    service.wantReleaseFor.mockResolvedValue(1);
    const body = { topic: "Afrobeat", release_id: 1 };
    addToWantlist.mockResolvedValueOnce({ kind: "owned" });
    expect((await post(want, "/api/explore/want", body)).status).toBe(409);
    addToWantlist.mockResolvedValueOnce({ kind: "not_configured" });
    expect((await post(want, "/api/explore/want", body)).status).toBe(409);
    addToWantlist.mockResolvedValueOnce({ kind: "discogs_error", status: 404, message: "gone" });
    expect((await post(want, "/api/explore/want", body)).status).toBe(404);
    addToWantlist.mockResolvedValueOnce({ kind: "discogs_error", status: 500, message: "down" });
    const failed = await post(want, "/api/explore/want", body);
    expect(failed.status).toBe(502);
    expect((await failed.json()).error).toBe("Discogs: down");
  });

  it("needs a master or a release", async () => {
    const res = await post(want, "/api/explore/want", { topic: "Afrobeat" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("master_id or release_id is required");
  });
});
