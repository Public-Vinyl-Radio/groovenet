import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../route";

const getCurrentUser = vi.hoisted(() => vi.fn());
const readAlbumOfTheDayStats = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/albumOfTheDay/albumOfTheDayService", () => ({ readAlbumOfTheDayStats }));

const get = (query = "") =>
  GET(new Request(`http://localhost:3000/api/albums/of-the-day/stats${query}`));

beforeEach(() => {
  vi.resetAllMocks();
  getCurrentUser.mockResolvedValue({ id: "user-1", name: "Adam", is_owner: true });
  readAlbumOfTheDayStats.mockResolvedValue({ engines: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/albums/of-the-day/stats (#1628)", () => {
  it("reads the calling profile's stats", async () => {
    const res = await get("?days=30");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ engines: [] });
    expect(readAlbumOfTheDayStats).toHaveBeenCalledWith("user-1", { days: 30 });
    await get("?since=2026-12-01");
    expect(readAlbumOfTheDayStats).toHaveBeenLastCalledWith("user-1", { since: "2026-12-01" });
  });

  it("refuses a bad query, or both days and since", async () => {
    expect((await get("?days=0")).status).toBe(400);
    const both = await get("?days=3&since=2026-12-01");
    expect(both.status).toBe(400);
    expect(await both.json()).toEqual({ error: "Use days or since, not both" });
    expect(readAlbumOfTheDayStats).not.toHaveBeenCalled();
  });

  it("needs a profile", async () => {
    getCurrentUser.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
  });

  it("reports a failure as a 500", async () => {
    readAlbumOfTheDayStats.mockRejectedValue(new Error("boom"));
    expect((await get()).status).toBe(500);
    readAlbumOfTheDayStats.mockRejectedValue("offline");
    expect((await get()).status).toBe(500);
  });
});
