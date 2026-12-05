import { beforeEach, describe, expect, it, vi } from "vitest";
import page1 from "./fixtures/discogs-wantlist-page-1.json";
import page2 from "./fixtures/discogs-wantlist-page-2.json";

const deps = vi.hoisted(() => ({
  getWantlistPage: vi.fn(),
  isWantlistImportEnabled: vi.fn(async () => true),
  findIdByUsername: vi.fn(async (): Promise<number | null> => 6),
  syncOwnership: vi.fn(async () => ({ wanted: 1, promoted: 0, passed: 0, notes: 1, ratings: 1 })),
}));
vi.mock("@/server/services/discogsApiClient", () => ({ getWantlistPage: deps.getWantlistPage }));
vi.mock("@/server/repositories/librarySettingsRepository", () => ({
  librarySettingsRepository: { isWantlistImportEnabled: deps.isWantlistImportEnabled },
}));
vi.mock("@/server/repositories/friendRepository", () => ({
  friendRepository: { findIdByUsername: deps.findIdByUsername },
}));
vi.mock("@/server/repositories/albumOwnershipRepository", () => ({
  albumOwnershipRepository: { syncOwnership: deps.syncOwnership },
}));
vi.mock("@/lib/serverDb", () => ({
  withDbTransaction: (fn: (client: unknown) => unknown) => fn("client"),
}));

import type { DiscogsWant } from "../discogsApiClient";
import { readWantlist, syncWantlistOwnership, toWantlistEntry } from "../discogsWantlistService";

const reporter = () => {
  const lines: string[] = [];
  return { lines, send: (t: string) => lines.push(t), ensureActive: vi.fn() };
};

describe("toWantlistEntry", () => {
  it("keeps the want's date, notes and rating", () => {
    expect(toWantlistEntry(page1.wants[0] as DiscogsWant)).toEqual({
      release_id: "1384001",
      date_added: "2026-03-14T09:30:00-07:00",
      notes: "Heard it at the shop, try the B side",
      rating: 4,
    });
  });

  it("turns missing or out-of-range values into none", () => {
    expect(toWantlistEntry(page2.wants[0] as DiscogsWant)).toEqual({
      release_id: "1384003",
      date_added: null,
      notes: "",
      rating: 0,
    });
    expect(
      toWantlistEntry({ id: 9, basic_information: undefined } as unknown as DiscogsWant),
    ).toMatchObject({ release_id: "9", date_added: null });
  });
});

describe("readWantlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deps.isWantlistImportEnabled.mockResolvedValue(true);
  });

  it("never asks Discogs when the library's setting is off", async () => {
    deps.isWantlistImportEnabled.mockResolvedValue(false);
    const r = reporter();
    expect(await readWantlist("dj", r)).toBeNull();
    expect(deps.isWantlistImportEnabled).toHaveBeenCalledWith("dj");
    expect(deps.getWantlistPage).not.toHaveBeenCalled();
    expect(r.lines).toEqual([]);
  });

  it("pages through every want", async () => {
    deps.getWantlistPage.mockResolvedValueOnce(page1).mockResolvedValueOnce(page2);
    const r = reporter();
    const wants = await readWantlist("dj", r);
    expect([...wants!.keys()]).toEqual(["1384001", "1384002", "1384003"]);
    expect(deps.getWantlistPage.mock.calls.map((c) => c[1])).toEqual([1, 2]);
    expect(r.ensureActive).toHaveBeenCalledTimes(2);
    expect(r.lines.at(-1)).toBe("Wantlist: 3 releases\n\n");
  });

  it("stops at an empty page, and on a page without pagination", async () => {
    deps.getWantlistPage.mockResolvedValueOnce({ wants: [], pagination: { page: 1, pages: 5 } });
    expect((await readWantlist("dj", reporter()))!.size).toBe(0);
    deps.getWantlistPage.mockResolvedValueOnce({ wants: page1.wants });
    expect((await readWantlist("dj", reporter()))!.size).toBe(2);
    deps.getWantlistPage.mockResolvedValueOnce({ pagination: { page: 1, pages: 1 } });
    expect((await readWantlist("dj", reporter()))!.size).toBe(0);
  });

  it("gives up whole, never with a partial list, when a page fails", async () => {
    deps.getWantlistPage.mockResolvedValueOnce(page1).mockRejectedValueOnce(new Error("HTTP 403"));
    const r = reporter();
    expect(await readWantlist("dj", r)).toBeNull();
    expect(r.lines.join("")).toContain(
      "Could not read the wantlist, so ownership is unchanged: HTTP 403",
    );
    deps.getWantlistPage.mockRejectedValueOnce("boom");
    expect(await readWantlist("dj", reporter())).toBeNull();
  });

  it("lets a lost lease stop it", async () => {
    const r = reporter();
    r.ensureActive.mockImplementation(() => {
      throw new Error("lease lost");
    });
    await expect(readWantlist("dj", r)).rejects.toThrow("lease lost");
  });

  it("takes its dependencies as arguments", async () => {
    const getPage = vi.fn(async () => page2);
    const wants = await readWantlist("dj", reporter(), {
      isEnabled: async () => true,
      getPage: getPage as never,
    });
    expect(wants!.size).toBe(1);
    expect(deps.getWantlistPage).not.toHaveBeenCalled();
  });
});

describe("syncWantlistOwnership", () => {
  beforeEach(() => vi.clearAllMocks());

  it("applies the sync rules for the library in a transaction", async () => {
    const wants = new Map([["1", toWantlistEntry(page1.wants[0] as DiscogsWant)]]);
    expect(await syncWantlistOwnership("dj", ["2"], wants)).toMatchObject({ wanted: 1 });
    expect(deps.syncOwnership).toHaveBeenCalledWith("client", 6, ["2"], [...wants.values()]);
  });

  it("does nothing for a library that doesn't exist yet", async () => {
    deps.findIdByUsername.mockResolvedValueOnce(null);
    expect(await syncWantlistOwnership("dj", [], new Map())).toBeNull();
    expect(deps.syncOwnership).not.toHaveBeenCalled();
  });
});
