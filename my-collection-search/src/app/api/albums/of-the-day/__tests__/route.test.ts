import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../route";

const getCurrentUser = vi.hoisted(() => vi.fn());
const readAlbumOfTheDay = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/albumOfTheDay/albumOfTheDayService", () => ({ readAlbumOfTheDay }));

const get = (query = "") => GET(new Request(`http://localhost:3000/api/albums/of-the-day${query}`));

beforeEach(() => {
  vi.resetAllMocks();
  getCurrentUser.mockResolvedValue({ id: "user-1", name: "Adam", is_owner: true });
  readAlbumOfTheDay.mockResolvedValue({ time_zone: "UTC", days: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/albums/of-the-day (#1627)", () => {
  it("reads the calling profile's days", async () => {
    const res = await get("?date=2026-12-22&days=3");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ time_zone: "UTC", days: [] });
    expect(readAlbumOfTheDay).toHaveBeenCalledWith("user-1", { date: "2026-12-22", days: 3 });
  });

  it("refuses a bad query", async () => {
    const res = await get("?days=0");
    expect(res.status).toBe(400);
    expect(readAlbumOfTheDay).not.toHaveBeenCalled();
  });

  it("needs a profile", async () => {
    getCurrentUser.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
  });

  it("reports a failure as a 500", async () => {
    readAlbumOfTheDay.mockRejectedValue(new Error("boom"));
    const res = await get();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Could not read album of the day" });
    readAlbumOfTheDay.mockRejectedValue("offline");
    expect((await get()).status).toBe(500);
  });
});
