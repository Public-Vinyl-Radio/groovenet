import { beforeEach, expect, it, vi } from "vitest";
import { http } from "@/services/http";
import { getAlbumOfTheDay, openAlbumOfTheDayPick } from "./albumOfTheDay";

vi.mock("@/services/http", () => ({ http: vi.fn() }));

beforeEach(() => vi.mocked(http).mockReset());

it("reads the days with no query when none is given", async () => {
  vi.mocked(http).mockResolvedValue({ days: [] });
  await getAlbumOfTheDay();
  expect(http).toHaveBeenCalledWith("/api/albums/of-the-day", {
    method: "GET",
    cache: "no-store",
  });
});

it("passes the date and the day count", async () => {
  vi.mocked(http).mockResolvedValue({ days: [] });
  await getAlbumOfTheDay({ date: "2026-12-22", days: 8 });
  expect(http).toHaveBeenCalledWith("/api/albums/of-the-day?date=2026-12-22&days=8", {
    method: "GET",
    cache: "no-store",
  });
});

it("posts the opened pick", async () => {
  vi.mocked(http).mockResolvedValue({ opened_at: "2026-12-23T15:00:00.000Z" });
  expect(await openAlbumOfTheDayPick({ date: "2026-12-23", slot: 2 })).toEqual({
    opened_at: "2026-12-23T15:00:00.000Z",
  });
  expect(http).toHaveBeenCalledWith("/api/albums/of-the-day/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: "2026-12-23", slot: 2 }),
  });
});
