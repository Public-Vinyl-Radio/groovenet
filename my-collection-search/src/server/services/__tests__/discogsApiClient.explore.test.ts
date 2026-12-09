import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", () => ({ http: (...a: unknown[]) => http(...a) }));

import {
  EXPLORE_PACE_MS,
  getArtistProfilePayload,
  getArtistReleasesPage,
  getLabelProfile,
  getLabelReleasesPage,
  getMasterPayload,
  getMasterVersionsPaced,
  resetExplorePacing,
  searchDatabasePage,
} from "../discogsApiClient";

// Exploration reads (#1418): their URLs, a 404 as null, and the one pace they share.

let clock = 1_000_000;
const sleep = vi.fn(async (ms: number) => {
  clock += ms;
});
const deps = { sleep, now: () => clock };
const url = (call = 0) => http.mock.calls[call][0] as string;
const failWith = (status: number) =>
  http.mockImplementation(async () => {
    throw Object.assign(new Error(`HTTP ${status}`), { status });
  });

beforeEach(() => {
  vi.resetAllMocks();
  sleep.mockImplementation(async (ms: number) => {
    clock += ms;
  });
  resetExplorePacing();
  http.mockResolvedValue({ ok: true });
});

describe("exploration reads", () => {
  it("ask Discogs for the right pages", async () => {
    await getArtistReleasesPage(30724, 2, 100, deps);
    expect(url()).toBe(
      "https://api.discogs.com/artists/30724/releases?sort=year&sort_order=asc&per_page=100&page=2",
    );
    await getLabelReleasesPage(1, 3, 100, deps);
    expect(url(1)).toBe("https://api.discogs.com/labels/1/releases?per_page=100&page=3");
    await getLabelProfile(1, deps);
    expect(url(2)).toBe("https://api.discogs.com/labels/1");
    await getArtistProfilePayload(7, deps);
    expect(url(3)).toBe("https://api.discogs.com/artists/7");
    await getMasterPayload(1000, deps);
    expect(url(4)).toBe("https://api.discogs.com/masters/1000");
    await searchDatabasePage(new URLSearchParams({ type: "master", style: "Dub" }), deps);
    expect(url(5)).toBe("https://api.discogs.com/database/search?type=master&style=Dub");
    await getMasterVersionsPaced(1000, deps);
    expect(url(6)).toContain("https://api.discogs.com/masters/1000/versions?format=Vinyl");
  });

  it("refuse an id that is not a positive integer", () => {
    expect(() => getMasterPayload(0, deps)).toThrow("Invalid Discogs id: 0");
    expect(() => getArtistReleasesPage(1.5, 1, 100, deps)).toThrow("Invalid Discogs id");
  });

  it("answer null for a 404 and throw any other failure", async () => {
    failWith(404);
    expect(await getMasterPayload(5, deps)).toBeNull();
    expect(await getLabelReleasesPage(5, 1, 100, deps)).toBeNull();
    failWith(401);
    await expect(searchDatabasePage(new URLSearchParams(), deps)).rejects.toThrow("HTTP 401");
    await expect(getArtistProfilePayload(5, deps)).rejects.toThrow("HTTP 401");
  });

  it("wait out one shared pace between requests, even when started together", async () => {
    await Promise.all([
      getMasterPayload(1, deps),
      getLabelProfile(2, deps),
      getArtistProfilePayload(3, deps),
    ]);
    expect(http).toHaveBeenCalledTimes(3);
    // The first goes at once; the other two each wait a full gap.
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([EXPLORE_PACE_MS, EXPLORE_PACE_MS]);
  });

  it("keep pacing after a request fails", async () => {
    failWith(500);
    await expect(getMasterPayload(1, deps)).rejects.toThrow("HTTP 500");
    http.mockResolvedValue({});
    await getMasterPayload(2, deps);
    expect(sleep).toHaveBeenCalledWith(EXPLORE_PACE_MS);
  });

  it("use the real clock and sleep when none is given", async () => {
    await getMasterPayload(1);
    resetExplorePacing();
    await getMasterVersionsPaced(1);
    expect(http).toHaveBeenCalledTimes(2);
  });
});
