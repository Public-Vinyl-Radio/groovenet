import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const addToWantlist = vi.hoisted(() => vi.fn());
const getCurrentUser = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/wantlistWriteService", () => ({ addToWantlist }));
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));

import { POST } from "../route";

const post = (body: unknown) =>
  POST(
    new NextRequest("http://app/api/wantlist", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

const response = { release_id: "9", outcome: "added", ownership: "wanted", error: null };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  getCurrentUser.mockResolvedValue({ id: "owner", is_owner: true });
});

describe("POST /api/wantlist (#1416)", () => {
  it("is for the owner profile only: a friend's or anonymous request never reaches Discogs", async () => {
    getCurrentUser.mockResolvedValue({ is_owner: false });
    expect((await post({ release_id: "9" })).status).toBe(403);
    getCurrentUser.mockResolvedValue(null);
    expect((await post({ release_id: "9" })).status).toBe(403);
    expect(addToWantlist).not.toHaveBeenCalled();
  });

  it("adds the release with its notes", async () => {
    addToWantlist.mockResolvedValue({ kind: "ok", response });
    const res = await post({ release_id: "9", notes: "first press" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(response);
    expect(addToWantlist).toHaveBeenCalledWith("9", {
      notes: "first press",
      topic: undefined,
      source: "album_page",
      profileId: "owner",
    });
  });

  it("passes the dig's topic and source, or the calling client, to the log (#1437)", async () => {
    addToWantlist.mockResolvedValue({ kind: "ok", response });
    await post({ release_id: "9", topic: "Afrobeat", source: "genre_explore" });
    expect(addToWantlist).toHaveBeenLastCalledWith("9", {
      notes: undefined,
      topic: "Afrobeat",
      source: "genre_explore",
      profileId: "owner",
    });
    await POST(
      new NextRequest("http://app/api/wantlist", {
        method: "POST",
        headers: { "X-Groovenet-Client": "cli" },
        body: JSON.stringify({ release_id: "9" }),
      }),
    );
    expect(addToWantlist).toHaveBeenLastCalledWith("9", {
      notes: undefined,
      topic: undefined,
      source: "cli",
      profileId: "owner",
    });
  });

  it("passes a not-imported result through as a 200 with its reason", async () => {
    const late = { ...response, outcome: "not_imported", ownership: null, error: "boom" };
    addToWantlist.mockResolvedValue({ kind: "ok", response: late });
    const res = await post({ release_id: "9" });
    expect(res.status).toBe(200);
    expect((await res.json()).error).toBe("boom");
  });

  it("rejects a bad body", async () => {
    expect((await post({ release_id: "../1" })).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect((await post("{")).status).toBe(400);
    expect(addToWantlist).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: "owned" }, 409],
    [{ kind: "not_configured" }, 409],
    [{ kind: "discogs_error", status: 404, message: "Release not found" }, 404],
    [{ kind: "discogs_error", status: 500, message: "down" }, 502],
    [{ kind: "discogs_error", status: null, message: "network" }, 502],
  ])("maps %j to %i", async (result, status) => {
    addToWantlist.mockResolvedValue(result);
    expect((await post({ release_id: "9" })).status).toBe(status);
  });

  it("reports a failure as 500", async () => {
    addToWantlist.mockRejectedValueOnce(new Error("db down"));
    const res = await post({ release_id: "9" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db down" });
    addToWantlist.mockRejectedValueOnce("boom");
    expect(await (await post({ release_id: "9" })).json()).toEqual({ error: "Unknown error" });
  });
});
