import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "../route";

const getCurrentUser = vi.hoisted(() => vi.fn());
const getPreferences = vi.hoisted(() => vi.fn());
const setPreferences = vi.hoisted(() => vi.fn());
const notificationsEnabled = vi.hoisted(() => vi.fn());
const resolveLibraryFriendId = vi.hoisted(() => vi.fn());
vi.mock("@/server/repositories/albumOfTheDayRepository", () => ({
  albumOfTheDayRepository: { resolveLibraryFriendId },
}));
vi.mock("@/server/notifications/notificationService", () => ({ notificationsEnabled }));
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/repositories/notificationRepository", () => ({
  notificationRepository: { getPreferences, setPreferences },
}));

const url = "http://localhost:3000/api/notifications/preferences";
const put = (body: unknown) =>
  PUT(
    new Request(url, {
      method: "PUT",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  getCurrentUser.mockResolvedValue({ id: "user-1", name: "Adam", is_owner: false });
  getPreferences.mockResolvedValue({});
  resolveLibraryFriendId.mockResolvedValue(6);
  notificationsEnabled.mockReturnValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/notifications/preferences", () => {
  it("lists the configurable categories with the registry's defaults", async () => {
    const res = await GET(new Request(url));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { preferences } = await res.json();
    expect(preferences.map((p: { category: string }) => p.category)).toEqual([
      "download_failed",
      "wantlist_price",
      "album_of_the_day",
    ]);
    expect(preferences.map((p: { enabled: boolean }) => p.enabled)).toEqual([true, true, false]);
    expect(getPreferences).toHaveBeenCalledWith("user-1");
  });

  it("warns when album of the day is on but the profile has no library (#1695)", async () => {
    getPreferences.mockResolvedValue({ album_of_the_day: true });
    resolveLibraryFriendId.mockResolvedValue(null);
    const { preferences } = await (await GET(new Request(url))).json();
    const byCategory = Object.fromEntries(
      preferences.map((p: { category: string; notice?: string | null }) => [p.category, p.notice]),
    );
    expect(byCategory.album_of_the_day).toMatch(/needs a library/);
    expect(byCategory.wantlist_price).toBeUndefined();
    resolveLibraryFriendId.mockResolvedValue(6);
    const ok = await (await GET(new Request(url))).json();
    expect(ok.preferences[2].notice).toBeNull();
  });

  it("says whether this server can push at all (#1656)", async () => {
    expect((await (await GET(new Request(url))).json()).push).toEqual({ available: true });
    notificationsEnabled.mockReturnValue(false);
    expect((await (await GET(new Request(url))).json()).push).toEqual({ available: false });
    // The save response carries it too, so a client never has to guess.
    const saved = await put({ preferences: [{ category: "wantlist_price", enabled: false }] });
    expect((await saved.json()).push).toEqual({ available: false });
  });

  it("shows a category the profile switched off", async () => {
    getPreferences.mockResolvedValue({ wantlist_price: false });
    const { preferences } = await (await GET(new Request(url))).json();
    expect(preferences[1]).toMatchObject({ category: "wantlist_price", enabled: false });
  });

  it("needs a profile", async () => {
    getCurrentUser.mockResolvedValue(null);
    expect((await GET(new Request(url))).status).toBe(401);
  });

  it("reports a storage failure without details", async () => {
    getPreferences.mockRejectedValue(new Error("db down"));
    const res = await GET(new Request(url));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Could not read notification preferences" });
    getPreferences.mockRejectedValue("odd");
    expect((await GET(new Request(url))).status).toBe(500);
  });
});

describe("PUT /api/notifications/preferences", () => {
  it("stores the choices and returns the full list", async () => {
    setPreferences.mockResolvedValue(undefined);
    getPreferences.mockResolvedValue({ download_failed: false });
    const res = await put({ preferences: [{ category: "download_failed", enabled: false }] });
    expect(res.status).toBe(200);
    expect(setPreferences).toHaveBeenCalledWith("user-1", [
      { category: "download_failed", enabled: false },
    ]);
    const { preferences } = await res.json();
    expect(preferences[0]).toMatchObject({ category: "download_failed", enabled: false });
  });

  it("refuses a category that is not configurable, such as test", async () => {
    for (const category of ["test", "made_up"]) {
      const res = await put({ preferences: [{ category, enabled: false }] });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain(category);
    }
    expect(setPreferences).not.toHaveBeenCalled();
  });

  it("refuses an invalid body or invalid JSON", async () => {
    expect((await put({ preferences: [] })).status).toBe(400);
    const res = await put("{nope");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON body" });
  });

  it("needs a profile", async () => {
    getCurrentUser.mockResolvedValue(null);
    expect(
      (await put({ preferences: [{ category: "download_failed", enabled: true }] })).status,
    ).toBe(401);
  });

  it("reports a storage failure without details", async () => {
    setPreferences.mockRejectedValue(new Error("db down"));
    const res = await put({ preferences: [{ category: "download_failed", enabled: true }] });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Could not save notification preferences" });
    setPreferences.mockRejectedValue("odd");
    expect(
      (await put({ preferences: [{ category: "download_failed", enabled: true }] })).status,
    ).toBe(500);
  });
});
