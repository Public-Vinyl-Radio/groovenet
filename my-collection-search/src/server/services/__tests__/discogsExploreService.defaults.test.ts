import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findIdByUsername: vi.fn(),
  findById: vi.fn(),
  refreshOriginalYears: vi.fn(),
  getReleasePath: vi.fn(),
  loadAlbum: vi.fn(),
}));
vi.mock("@/lib/serverDb", () => ({ dbQuery: vi.fn(), dbPool: { pool: true } }));
vi.mock("@/server/repositories/friendRepository", () => ({
  friendRepository: { findIdByUsername: mocks.findIdByUsername, findById: mocks.findById },
}));
vi.mock("@/server/repositories/albumFactsRepository", () => ({
  albumFactsRepository: { refreshOriginalYears: mocks.refreshOriginalYears },
}));
vi.mock("@/server/services/discogsManifestService", () => ({
  getReleasePath: mocks.getReleasePath,
  loadAlbum: mocks.loadAlbum,
}));

import { defaultExploreDeps } from "../discogsExploreService";

// The production wiring of the exploration service (#1418).

const username = process.env.DISCOGS_USERNAME;
beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  if (username === undefined) delete process.env.DISCOGS_USERNAME;
  else process.env.DISCOGS_USERNAME = username;
});

describe("defaultExploreDeps", () => {
  it("marks against the library of DISCOGS_USERNAME, or none", async () => {
    process.env.DISCOGS_USERNAME = " saegey ";
    mocks.findIdByUsername.mockResolvedValue(6);
    expect(await defaultExploreDeps.ownerFriendId()).toBe(6);
    expect(mocks.findIdByUsername).toHaveBeenCalledWith("saegey");
    delete process.env.DISCOGS_USERNAME;
    expect(await defaultExploreDeps.ownerFriendId()).toBeNull();
  });

  it("reads a library's saved release file, or nothing", async () => {
    mocks.findById.mockResolvedValue({ id: 6, username: "dj" });
    mocks.getReleasePath.mockReturnValue("/x/release_1.json");
    mocks.loadAlbum.mockReturnValue({ labels: [] });
    expect(await defaultExploreDeps.readRelease(6, "1")).toEqual({ labels: [] });
    expect(mocks.getReleasePath).toHaveBeenCalledWith("dj", "1");
    mocks.getReleasePath.mockReturnValue(null);
    expect(await defaultExploreDeps.readRelease(6, "2")).toBeNull();
    mocks.findById.mockResolvedValue(null);
    expect(await defaultExploreDeps.readRelease(7, "1")).toBeNull();
  });

  it("recomputes original years for a saved master, logs and tells the time", async () => {
    await defaultExploreDeps.masterYearSaved(1000);
    expect(mocks.refreshOriginalYears).toHaveBeenCalledWith({ pool: true }, { masterIds: [1000] });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    defaultExploreDeps.log("hello");
    expect(info).toHaveBeenCalledWith("[discogs-explore] hello");
    expect(defaultExploreDeps.now()).toBeInstanceOf(Date);
  });
});
