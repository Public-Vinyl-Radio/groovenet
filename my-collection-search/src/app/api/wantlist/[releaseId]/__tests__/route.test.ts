import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const removeFromWantlist = vi.hoisted(() => vi.fn());
const getCurrentUser = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/wantlistWriteService", () => ({ removeFromWantlist }));
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));

import { DELETE } from "../route";

const del = (releaseId: string, query = "", headers: Record<string, string> = {}) =>
  DELETE(
    new NextRequest(`http://app/api/wantlist/${releaseId}${query}`, { method: "DELETE", headers }),
    { params: Promise.resolve({ releaseId }) },
  );

const response = { release_id: "9", outcome: "removed", ownership: "passed" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  getCurrentUser.mockResolvedValue({ id: "owner", is_owner: true });
});

describe("DELETE /api/wantlist/{releaseId} (#1416)", () => {
  it("is for the owner profile only", async () => {
    getCurrentUser.mockResolvedValue({ is_owner: false });
    expect((await del("9")).status).toBe(403);
    getCurrentUser.mockResolvedValue(null);
    expect((await del("9")).status).toBe(403);
    expect(removeFromWantlist).not.toHaveBeenCalled();
  });

  it("removes the release", async () => {
    removeFromWantlist.mockResolvedValue({ kind: "ok", response });
    const res = await del("9");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(response);
    expect(removeFromWantlist).toHaveBeenCalledWith("9", {
      topic: undefined,
      source: "album_page",
      profileId: "owner",
    });
  });

  it("passes the dig's topic and source to the exploration log (#1437)", async () => {
    removeFromWantlist.mockResolvedValue({ kind: "ok", response });
    await del("9", "?topic=Afrobeat&source=genre_explore");
    expect(removeFromWantlist).toHaveBeenCalledWith("9", {
      topic: "Afrobeat",
      source: "genre_explore",
      profileId: "owner",
    });
    await del("9", "", { "X-Groovenet-Client": "mcp" });
    expect(removeFromWantlist).toHaveBeenLastCalledWith("9", {
      topic: undefined,
      source: "mcp",
      profileId: "owner",
    });
    expect((await del("9", "?source=web")).status).toBe(400);
  });

  it("rejects a release id that is not digits", async () => {
    expect((await del("abc")).status).toBe(400);
    expect(removeFromWantlist).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: "not_configured" }, 409],
    [{ kind: "discogs_error", status: 500, message: "down" }, 502],
  ])("maps %j to %i", async (result, status) => {
    removeFromWantlist.mockResolvedValue(result);
    expect((await del("9")).status).toBe(status);
  });

  it("reports a failure as 500", async () => {
    removeFromWantlist.mockRejectedValueOnce(new Error("db down"));
    expect(await (await del("9")).json()).toEqual({ error: "db down" });
    removeFromWantlist.mockRejectedValueOnce("boom");
    expect(await (await del("9")).json()).toEqual({ error: "Unknown error" });
  });
});
