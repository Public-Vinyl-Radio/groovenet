import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../route";

const getCurrentUser = vi.hoisted(() => vi.fn());
const openAlbumOfTheDayPick = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/albumOfTheDay/albumOfTheDayService", () => ({ openAlbumOfTheDayPick }));

const post = (body: unknown) =>
  POST(
    new Request("http://localhost:3000/api/albums/of-the-day/open", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  getCurrentUser.mockResolvedValue({ id: "user-1", name: "Adam", is_owner: true });
  openAlbumOfTheDayPick.mockResolvedValue({ opened_at: "2026-12-23T15:00:00.000Z" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/albums/of-the-day/open (#1644)", () => {
  it("records the open for the calling profile", async () => {
    const res = await post({ date: "2026-12-23", slot: 2 });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ opened_at: "2026-12-23T15:00:00.000Z" });
    expect(openAlbumOfTheDayPick).toHaveBeenCalledWith("user-1", { date: "2026-12-23", slot: 2 });
  });

  it("refuses a bad body", async () => {
    expect((await post({ date: "yesterday", slot: 2 })).status).toBe(400);
    expect((await post("not json")).status).toBe(400);
    expect(openAlbumOfTheDayPick).not.toHaveBeenCalled();
  });

  it("needs a profile", async () => {
    getCurrentUser.mockResolvedValue(null);
    expect((await post({ date: "2026-12-23", slot: 1 })).status).toBe(401);
  });

  it("answers 404 for a pick the profile doesn't have", async () => {
    openAlbumOfTheDayPick.mockResolvedValue(null);
    expect((await post({ date: "2026-12-23", slot: 3 })).status).toBe(404);
  });

  it("reports a failure as a 500", async () => {
    openAlbumOfTheDayPick.mockRejectedValue(new Error("boom"));
    expect((await post({ date: "2026-12-23", slot: 1 })).status).toBe(500);
    openAlbumOfTheDayPick.mockRejectedValue("offline");
    expect((await post({ date: "2026-12-23", slot: 1 })).status).toBe(500);
  });
});
