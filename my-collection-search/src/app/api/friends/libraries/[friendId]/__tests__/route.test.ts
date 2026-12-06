import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const update = vi.hoisted(() => vi.fn());
vi.mock("@/server/repositories/librarySettingsRepository", () => ({
  librarySettingsRepository: { update },
}));

import { PATCH } from "../route";

const call = (friendId: string, body: string) =>
  PATCH(
    new NextRequest(`http://localhost/api/friends/libraries/${friendId}`, {
      method: "PATCH",
      body,
      headers: { "Content-Type": "application/json" },
    }),
    { params: Promise.resolve({ friendId }) },
  );

describe("PATCH /api/friends/libraries/{friendId} (#1384)", () => {
  beforeEach(() => vi.resetAllMocks());

  it("turns the wantlist import on and returns the settings", async () => {
    update.mockResolvedValue({
      friend_id: 4,
      import_wantlist: true,
      track_market: false,
      bandcamp_lookup: false,
    });
    const res = await call("4", JSON.stringify({ import_wantlist: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      friend_id: 4,
      import_wantlist: true,
      track_market: false,
      bandcamp_lookup: false,
    });
    expect(update).toHaveBeenCalledWith(4, { import_wantlist: true });
  });

  it("turns Discogs price tracking on (#1396)", async () => {
    update.mockResolvedValue({
      friend_id: 4,
      import_wantlist: false,
      track_market: true,
      bandcamp_lookup: false,
    });
    const res = await call("4", JSON.stringify({ track_market: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      friend_id: 4,
      import_wantlist: false,
      track_market: true,
      bandcamp_lookup: false,
    });
    expect(update).toHaveBeenCalledWith(4, { track_market: true });
  });

  it.each([
    ["abc", "{}"],
    ["0", JSON.stringify({ import_wantlist: true })],
    ["4", "{}"],
    ["4", JSON.stringify({ import_wantlist: "yes" })],
  ])("rejects library %s with body %s", async (id, body) => {
    const res = await call(id, body);
    expect(res.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it("is a 400 for a body that isn't JSON", async () => {
    const res = await call("4", "{");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON body" });
  });

  it("is a 404 for an unknown library", async () => {
    update.mockResolvedValue(null);
    const res = await call("99", JSON.stringify({ import_wantlist: false }));
    expect(res.status).toBe(404);
  });

  it.each([new Error("db down"), "db down"])("is a 500 when saving fails (%s)", async (err) => {
    update.mockRejectedValue(err);
    const res = await call("4", JSON.stringify({ import_wantlist: true }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db down" });
  });
});
