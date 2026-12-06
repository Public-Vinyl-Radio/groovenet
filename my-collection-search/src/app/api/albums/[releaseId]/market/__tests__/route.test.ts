import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getAlbumMarket = vi.hoisted(() => vi.fn());
const requestMarketRefresh = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/albumMarketService", async () => {
  const actual = await vi.importActual<typeof import("@/server/services/albumMarketService")>(
    "@/server/services/albumMarketService",
  );
  return { ...actual, getAlbumMarket, requestMarketRefresh };
});

import { GET, POST } from "../route";

const market = {
  release_id: "1",
  friend_id: 6,
  enabled: true,
  wanted: true,
  refreshing: false,
  checked_at: "2026-12-01T10:00:00.000Z",
  this_pressing: {
    release_id: "1",
    year: null,
    label: null,
    country: null,
    format: null,
    num_for_sale: 2,
    lowest_price: 12.5,
    currency: "USD",
    sell_url: "https://www.discogs.com/sell/release/1",
  },
  suggested_vg_plus: 20,
  suggested_currency: "USD",
  cheapest_other: null,
  cheapest_other_first: false,
  repress_available: false,
  deal: true,
  pressings_checked: 1,
  master_sell_url: null,
  bandcamp: {
    enabled: false,
    refreshing: false,
    checked_at: null,
    state: "not_checked",
    url: null,
    title: null,
    artist: null,
    label: null,
    confirmed: false,
    packages_known: true,
    vinyl: [],
    digital: null,
    vinyl_in_stock: false,
  },
};

type Handler = (
  request: NextRequest,
  context: { params: Promise<{ releaseId: string }> },
) => Promise<Response>;

const call = (fn: Handler, query: string) =>
  fn(new NextRequest(`http://app/api/albums/1/market${query}`, { method: "GET" }), {
    params: Promise.resolve({ releaseId: "1" }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/albums/{releaseId}/market (#1396)", () => {
  it("returns the stored panel data", async () => {
    getAlbumMarket.mockResolvedValue(market);
    const res = await call(GET, "?friend_id=6");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(market);
    expect(getAlbumMarket).toHaveBeenCalledWith("1", 6);
  });

  it("needs a valid friend_id", async () => {
    for (const query of ["", "?friend_id=abc", "?friend_id=0"]) {
      expect((await call(GET, query)).status).toBe(400);
    }
    expect(getAlbumMarket).not.toHaveBeenCalled();
  });

  it("is 404 for an unknown album and 500 for a failure", async () => {
    getAlbumMarket.mockResolvedValueOnce(null);
    expect((await call(GET, "?friend_id=6")).status).toBe(404);
    getAlbumMarket.mockRejectedValueOnce(new Error("db down"));
    const res = await call(GET, "?friend_id=6");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db down" });
    getAlbumMarket.mockRejectedValueOnce("x");
    expect(await (await call(GET, "?friend_id=6")).json()).toEqual({ error: "Unknown error" });
  });
});

describe("POST /api/albums/{releaseId}/market (#1396)", () => {
  it.each(["queued", "already_running"])("answers 202 when %s", async (kind) => {
    requestMarketRefresh.mockResolvedValue({ kind });
    const res = await call(POST, "?friend_id=6");
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: kind });
    expect(requestMarketRefresh).toHaveBeenCalledWith("1", 6);
  });

  it("needs a valid friend_id", async () => {
    expect((await call(POST, "")).status).toBe(400);
    expect(requestMarketRefresh).not.toHaveBeenCalled();
  });

  it.each([
    ["not_found", 404],
    ["not_wanted", 409],
    ["disabled", 409],
    ["no_token", 409],
  ])("maps %s to %i", async (kind, status) => {
    requestMarketRefresh.mockResolvedValue({ kind });
    const res = await call(POST, "?friend_id=6");
    expect(res.status).toBe(status);
    expect(typeof (await res.json()).error).toBe("string");
  });

  it("is 500 for a failure", async () => {
    requestMarketRefresh.mockRejectedValue(new Error("db down"));
    expect((await call(POST, "?friend_id=6")).status).toBe(500);
    requestMarketRefresh.mockRejectedValue("x");
    expect(await (await call(POST, "?friend_id=6")).json()).toEqual({ error: "Unknown error" });
  });
});
