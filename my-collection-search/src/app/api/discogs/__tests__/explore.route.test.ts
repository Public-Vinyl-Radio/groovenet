import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const service = vi.hoisted(() => ({
  getArtistDiscography: vi.fn(),
  getLabelReleases: vi.fn(),
  searchDiscogsMasters: vi.fn(),
  getMasterDetail: vi.fn(),
  resolveArtistRef: vi.fn(),
  resolveLabelRef: vi.fn(),
}));
const getCurrentUser = vi.hoisted(() => vi.fn());
const hasDiscogsToken = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/services/discogsApiClient", () => ({ hasDiscogsToken }));
vi.mock("@/server/services/discogsExploreService", async () => {
  class ExploreError extends Error {
    constructor(
      readonly code: string,
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  }
  return { ...service, ExploreError, NO_TOKEN_MESSAGE: "needs a token" };
});

import { ExploreError } from "@/server/services/discogsExploreService";
import { GET as discography } from "../artists/[id]/discography/route";
import { GET as labelReleases } from "../labels/[id]/releases/route";
import { GET as search } from "../search/route";
import { GET as master } from "../masters/[id]/route";

const req = (path: string) => new NextRequest(`http://app${path}`);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const MockError = ExploreError as unknown as new (
  code: string,
  message: string,
  status: number,
) => Error;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  getCurrentUser.mockResolvedValue({ is_owner: true });
  hasDiscogsToken.mockReturnValue(true);
  service.resolveArtistRef.mockResolvedValue(30724);
  service.resolveLabelRef.mockResolvedValue(1);
});

describe("Discogs exploration routes (#1418)", () => {
  it("are for the owner profile only", async () => {
    getCurrentUser.mockResolvedValue({ is_owner: false });
    expect((await discography(req("/api/discogs/artists/1/discography"), ctx("1"))).status).toBe(
      403,
    );
    getCurrentUser.mockResolvedValue(null);
    expect((await search(req("/api/discogs/search?style=Dub"))).status).toBe(403);
    expect(service.searchDiscogsMasters).not.toHaveBeenCalled();
  });

  it("answer 409 without a token, before looking anything up", async () => {
    hasDiscogsToken.mockReturnValue(false);
    const res = await discography(req("/api/discogs/artists/x/discography"), ctx("x"));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "needs a token", code: "no_token" });
    expect(service.resolveArtistRef).not.toHaveBeenCalled();
  });

  it("pass a discography request through with its flags", async () => {
    service.getArtistDiscography.mockResolvedValue({ items: [] });
    const res = await discography(
      req(
        "/api/discogs/artists/santana/discography?include_owned=false&formats=all&refresh=1&max_pages=2",
      ),
      ctx("santana"),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [] });
    expect(service.resolveArtistRef).toHaveBeenCalledWith("santana");
    expect(service.getArtistDiscography).toHaveBeenCalledWith(30724, {
      includeOwned: false,
      formats: "all",
      refresh: true,
      maxPages: 2,
    });
  });

  it("pass a label request through, resolving the ref against the owner's library", async () => {
    service.getLabelReleases.mockResolvedValue({ items: [] });
    expect(
      (await labelReleases(req("/api/discogs/labels/planet-e/releases"), ctx("planet-e"))).status,
    ).toBe(200);
    expect(service.resolveLabelRef).toHaveBeenCalledWith("planet-e", null);
    expect(service.getLabelReleases).toHaveBeenCalledWith(1, {
      includeOwned: undefined,
      formats: undefined,
      refresh: undefined,
      maxPages: undefined,
    });
  });

  it("validate and pass a search through", async () => {
    service.searchDiscogsMasters.mockResolvedValue({ items: [] });
    const res = await search(
      req(
        "/api/discogs/search?style=Afrobeat&year_from=1970&year_to=1979&country=Nigeria&sort=want",
      ),
    );
    expect(res.status).toBe(200);
    expect(service.searchDiscogsMasters).toHaveBeenCalledWith(
      {
        style: "Afrobeat",
        genre: undefined,
        year_from: 1970,
        year_to: 1979,
        country: "Nigeria",
        sort: "want",
      },
      expect.objectContaining({ formats: undefined }),
    );
    const bad = await search(req("/api/discogs/search?country=Nigeria"));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("style or genre is required");
    const range = await search(req("/api/discogs/search?genre=Jazz&max_pages=0"));
    expect((await range.json()).error).toMatch(/^max_pages: /);
  });

  it("pass a master request through, refusing a non-numeric id", async () => {
    service.getMasterDetail.mockResolvedValue({ master_id: 1000 });
    expect(
      (await master(req("/api/discogs/masters/1000?include_versions=true"), ctx("1000"))).status,
    ).toBe(200);
    expect(service.getMasterDetail).toHaveBeenCalledWith(1000, {
      refresh: undefined,
      includeVersions: true,
    });
    expect((await master(req("/api/discogs/masters/abc"), ctx("abc"))).status).toBe(400);
  });

  it("answer an exploration error with its status, and anything else with 500", async () => {
    service.getMasterDetail.mockRejectedValue(
      new MockError("not_found", "Discogs has no master 5", 404),
    );
    const res = await master(req("/api/discogs/masters/5"), ctx("5"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Discogs has no master 5", code: "not_found" });

    service.resolveArtistRef.mockRejectedValue(new MockError("shared_id", "Various", 400));
    expect(
      (await discography(req("/api/discogs/artists/194/discography"), ctx("194"))).status,
    ).toBe(400);

    service.getLabelReleases.mockRejectedValue(new Error("db down"));
    const crash = await labelReleases(req("/api/discogs/labels/1/releases"), ctx("1"));
    expect(crash.status).toBe(500);
    expect(await crash.json()).toEqual({ error: "db down" });
    service.getLabelReleases.mockRejectedValue("weird");
    expect(
      await (await labelReleases(req("/api/discogs/labels/1/releases"), ctx("1"))).json(),
    ).toEqual({
      error: "Unknown error",
    });
  });
});
