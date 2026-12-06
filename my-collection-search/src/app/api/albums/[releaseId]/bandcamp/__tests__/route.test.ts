import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requestBandcampRefresh = vi.hoisted(() => vi.fn());
const decideBandcampMatch = vi.hoisted(() => vi.fn());
const getCurrentUser = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/albumBandcampService", () => ({
  requestBandcampRefresh,
  decideBandcampMatch,
}));
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));

import { PATCH, POST } from "../route";

const bandcamp = {
  enabled: true,
  refreshing: false,
  checked_at: null,
  state: "none",
  url: null,
  title: null,
  artist: null,
  label: null,
  confirmed: false,
  packages_known: true,
  vinyl: [],
  digital: null,
  vinyl_in_stock: false,
};

type Handler = (
  request: NextRequest,
  context: { params: Promise<{ releaseId: string }> },
) => Promise<Response>;

const call = (fn: Handler, query: string, method: string, body?: string) =>
  fn(new NextRequest(`http://app/api/albums/1/bandcamp${query}`, { method, body }), {
    params: Promise.resolve({ releaseId: "1" }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  getCurrentUser.mockResolvedValue({ is_owner: true });
});

describe("POST /api/albums/{releaseId}/bandcamp (#1397)", () => {
  it.each(["queued", "already_running"])("answers 202 when %s", async (kind) => {
    requestBandcampRefresh.mockResolvedValue({ kind });
    const res = await call(POST, "?friend_id=6", "POST");
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: kind });
    expect(requestBandcampRefresh).toHaveBeenCalledWith("1", 6);
  });

  it.each([
    ["not_found", 404],
    ["not_wanted", 409],
    ["disabled", 409],
  ])("maps %s to %i", async (kind, status) => {
    requestBandcampRefresh.mockResolvedValue({ kind });
    expect((await call(POST, "?friend_id=6", "POST")).status).toBe(status);
  });

  it("needs a valid friend_id, and reports a failure as 500", async () => {
    expect((await call(POST, "", "POST")).status).toBe(400);
    expect(requestBandcampRefresh).not.toHaveBeenCalled();
    requestBandcampRefresh.mockRejectedValueOnce(new Error("db down"));
    const res = await call(POST, "?friend_id=6", "POST");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db down" });
    requestBandcampRefresh.mockRejectedValueOnce("boom");
    expect(await (await call(POST, "?friend_id=6", "POST")).json()).toEqual({
      error: "Unknown error",
    });
  });
});

describe("PATCH /api/albums/{releaseId}/bandcamp (#1397)", () => {
  const patch = (query: string, body: unknown) =>
    call(PATCH, query, "PATCH", typeof body === "string" ? body : JSON.stringify(body));

  it("is for the owner profile only", async () => {
    getCurrentUser.mockResolvedValue({ is_owner: false });
    expect((await patch("?friend_id=6", { decision: "reject" })).status).toBe(403);
    getCurrentUser.mockResolvedValue(null);
    expect((await patch("?friend_id=6", { decision: "reject" })).status).toBe(403);
    expect(decideBandcampMatch).not.toHaveBeenCalled();
  });

  it("returns the row after the decision", async () => {
    decideBandcampMatch.mockResolvedValue({ kind: "ok", bandcamp });
    const res = await patch("?friend_id=6", { decision: "confirm" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(bandcamp);
    expect(decideBandcampMatch).toHaveBeenCalledWith("1", 6, "confirm");
  });

  it("rejects a bad friend_id, decision or body", async () => {
    expect((await patch("", { decision: "confirm" })).status).toBe(400);
    expect((await patch("?friend_id=6", { decision: "maybe" })).status).toBe(400);
    expect((await patch("?friend_id=6", "{nope")).status).toBe(400);
    expect(decideBandcampMatch).not.toHaveBeenCalled();
  });

  it.each([
    ["not_found", 404],
    ["not_wanted", 409],
    ["disabled", 409],
    ["no_match", 409],
  ])("maps %s to %i", async (kind, status) => {
    decideBandcampMatch.mockResolvedValue({ kind });
    expect((await patch("?friend_id=6", { decision: "reject" })).status).toBe(status);
  });

  it("reports a failure as 500", async () => {
    decideBandcampMatch.mockRejectedValue(new Error("db down"));
    const res = await patch("?friend_id=6", { decision: "reject" });
    expect(res.status).toBe(500);
  });
});
