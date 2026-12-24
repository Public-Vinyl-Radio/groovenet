import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  getTarget: vi.fn(),
  listDue: vi.fn(),
  claimRefresh: vi.fn(),
  markFailed: vi.fn(),
  releaseClaim: vi.fn(),
  saveResult: vi.fn(),
  getRow: vi.fn(),
  listRejected: vi.fn(),
  confirm: vi.fn(),
  reject: vi.fn(),
  getBadges: vi.fn(),
}));
const market = vi.hoisted(() => ({ getOwnership: vi.fn() }));
const settings = vi.hoisted(() => ({ isBandcampLookupEnabled: vi.fn() }));
const http = vi.hoisted(() => ({ requests: 0, enabledAtRequest: [] as boolean[] }));

vi.mock("@/server/repositories/albumBandcampRepository", () => ({
  albumBandcampRepository: repo,
}));
vi.mock("@/server/repositories/albumMarketRepository", () => ({
  albumMarketRepository: market,
}));
vi.mock("@/server/repositories/librarySettingsRepository", () => ({
  librarySettingsRepository: settings,
}));

import {
  BANDCAMP_BATCH_SIZE,
  bandcampRefreshIntervalDays,
  buildAlbumBandcamp,
  decideBandcampMatch,
  getAlbumBandcamp,
  getBandcampBadges,
  lookupAlbum,
  refreshAlbumBandcamp,
  requestBandcampRefresh,
  runBandcampRefresh,
  type BandcampClient,
} from "../albumBandcampService";
import { BandcampDisabledError } from "../bandcampHttp";
import type { BandcampRow, BandcampTarget } from "@/server/repositories/albumBandcampRepository";

const fixture = (name: string) =>
  fs.readFileSync(path.join(__dirname, "../../../lib/bandcamp/__tests__/fixtures", name), "utf8");

const SEARCH = JSON.parse(fixture("search-khruangbin.json"));
const NS = "https://khruangbin.bandcamp.com/album/con-todo-el-mundo-n-s-america-edition";
const WORLD = "https://khruangbin.bandcamp.com/album/con-todo-el-mundo-world-ex-n-s-america";

const TRACKS = [
  "Como Me Quieres",
  "Lady and Man",
  "Maria También",
  "August 10",
  "Como Te Quiero",
  "Shades of Man",
  "Evan Finds the Third Room",
  "A Hymn",
  "Rules",
  "Friday Morning",
];

const target = (over: Partial<BandcampTarget> = {}): BandcampTarget => ({
  release_id: "100",
  friend_id: 1,
  title: "Con Todo El Mundo",
  artist: "Khruangbin",
  credits: [],
  tracks: TRACKS,
  confirmed_url: null,
  ...over,
});

/** A fake Bandcamp: the recorded search, and album pages by URL. */
function client(pages: Record<string, string | Error>, search: unknown = SEARCH) {
  const calls = { search: [] as string[], pages: [] as string[] };
  const c: BandcampClient = {
    searchAlbums: vi.fn(async (q: string) => {
      calls.search.push(q);
      return search;
    }),
    albumPage: vi.fn(async (url: string) => {
      calls.pages.push(url);
      const page = pages[url];
      if (page instanceof Error) throw page;
      if (page === undefined) throw new Error(`unexpected ${url}`);
      return page;
    }),
  };
  return { c, calls };
}

beforeEach(() => {
  vi.resetAllMocks();
  http.requests = 0;
  settings.isBandcampLookupEnabled.mockResolvedValue(true);
  repo.listRejected.mockResolvedValue(new Set());
  repo.getTarget.mockResolvedValue(target());
});

describe("lookupAlbum() (#1397)", () => {
  it("searches artist and title, and stops at the first page that matches", async () => {
    const { c, calls } = client({ [NS]: fixture("album-lp-in-stock.html") });
    const result = await lookupAlbum(target(), new Set(), c);
    expect(calls.search).toEqual(["Khruangbin Con Todo El Mundo"]);
    expect(calls.pages).toEqual([NS]);
    expect(result).toMatchObject({
      status: "matched",
      confirmed: false,
      url: NS,
      label: "Dead Oceans",
      packages_known: true,
    });
    expect(result.vinyl).toHaveLength(1);
    expect(result.digital).toMatchObject({ price: 10 });
  });

  it("drops Discogs' (2) suffix and an empty artist from the search", async () => {
    const { c, calls } = client({}, { auto: { results: [] } });
    await lookupAlbum(target({ artist: "Khruangbin (2)" }), new Set(), c);
    await lookupAlbum(target({ artist: "Various" }), new Set(), c);
    expect(calls.search).toEqual(["Khruangbin Con Todo El Mundo", "Con Todo El Mundo"]);
  });

  it("is none when the search finds nothing close, and fetches no page", async () => {
    const { c, calls } = client({}, JSON.parse(fixture("search-noise.json")));
    expect(await lookupAlbum(target(), new Set(), c)).toMatchObject({ status: "none", url: null });
    expect(calls.pages).toEqual([]);
  });

  it("is none for the same title with another tracklist, and tries the next candidate", async () => {
    const { c, calls } = client({
      [NS]: fixture("album-lp-in-stock.html"),
      [WORLD]: fixture("album-lp-in-stock.html"),
    });
    const other = target({ tracks: ["Nothing", "Like", "These", "Songs", "At All"] });
    expect(await lookupAlbum(other, new Set(), c)).toMatchObject({ status: "none" });
    expect(calls.pages).toEqual([NS, WORLD]);
  });

  it("keeps the best possible match when no page is a clean match", async () => {
    const { c } = client({
      [NS]: fixture("album-lp-in-stock.html"),
      [WORLD]: fixture("album-lp-in-stock.html"),
    });
    const result = await lookupAlbum(target({ tracks: [] }), new Set(), c);
    expect(result).toMatchObject({ status: "possible", url: NS });
    // The page's prices are kept, ready for the owner's confirmation.
    expect(result.vinyl).toHaveLength(1);
  });

  it("never offers a rejected URL, whether it is the hit or the page's own address", async () => {
    const { c, calls } = client({ [WORLD]: fixture("album-lp-in-stock.html") });
    const rejected = new Set([
      "khruangbin.bandcamp.com/album/con-todo-el-mundo-n-s-america-edition",
    ]);
    const result = await lookupAlbum(target(), rejected, c);
    expect(calls.pages).toEqual([WORLD]);
    // The WORLD hit serves a page that says it is the rejected N & S address.
    expect(result).toMatchObject({ status: "none" });
  });

  it("reads a confirmed page again instead of searching", async () => {
    const { c, calls } = client({ [NS]: fixture("album-lp-sold-out.html") });
    const result = await lookupAlbum(target({ confirmed_url: NS }), new Set(), c);
    expect(calls.search).toEqual([]);
    expect(result).toMatchObject({ status: "matched", confirmed: true });
  });

  it("skips a page it cannot read, but throws when every page failed", async () => {
    const broken = client({
      [NS]: fixture("album-markup-changed.html"),
      [WORLD]: new Error("HTTP 500"),
    });
    await expect(lookupAlbum(target(), new Set(), broken.c)).rejects.toThrow(/no album data/);

    const partly = client({
      [NS]: fixture("album-markup-changed.html"),
      [WORLD]: fixture("album-lp-in-stock.html"),
    });
    expect(await lookupAlbum(target(), new Set(), partly.c)).toMatchObject({
      status: "matched",
      url: NS,
    });
  });

  it("stops on a rate limit or the setting going off, rather than trying the next page", async () => {
    const limited = client({
      [NS]: Object.assign(new Error("HTTP 429"), { status: 429 }),
      [WORLD]: fixture("album-lp-in-stock.html"),
    });
    await expect(lookupAlbum(target(), new Set(), limited.c)).rejects.toMatchObject({
      status: 429,
    });
    expect(limited.calls.pages).toEqual([NS]);
    const off = client({ [NS]: new BandcampDisabledError() });
    await expect(lookupAlbum(target(), new Set(), off.c)).rejects.toBeInstanceOf(
      BandcampDisabledError,
    );
  });

  it("fails on a search it cannot read", async () => {
    await expect(lookupAlbum(target(), new Set(), client({}, { nope: 1 }).c)).rejects.toThrow(
      /search results missing/,
    );
  });
});

describe("refreshAlbumBandcamp() (#1397)", () => {
  const ref = { release_id: "100", friend_id: 1 };

  it("makes no request and releases the claim while the setting is off", async () => {
    settings.isBandcampLookupEnabled.mockResolvedValue(false);
    const { c } = client({});
    expect(await refreshAlbumBandcamp(ref, { client: c })).toBe("skipped");
    expect(repo.releaseClaim).toHaveBeenCalledWith("100", 1);
    expect(c.searchAlbums).not.toHaveBeenCalled();
    expect(c.albumPage).not.toHaveBeenCalled();
    expect(repo.saveResult).not.toHaveBeenCalled();
  });

  it("skips an album that is no longer wanted", async () => {
    repo.getTarget.mockResolvedValue(null);
    expect(await refreshAlbumBandcamp(ref, { client: client({}).c })).toBe("skipped");
    expect(repo.releaseClaim).toHaveBeenCalledWith("100", 1);
  });

  it("saves the result", async () => {
    const { c } = client({ [NS]: fixture("album-lp-in-stock.html") });
    expect(await refreshAlbumBandcamp(ref, { client: c })).toBe("refreshed");
    expect(repo.saveResult).toHaveBeenCalledWith(
      "100",
      1,
      expect.objectContaining({ status: "matched", url: NS }),
    );
  });

  it("marks a failure, a rate limit and the setting going off mid-run", async () => {
    const bad = client({}, { nope: 1 });
    expect(await refreshAlbumBandcamp(ref, { client: bad.c })).toBe("failed");
    expect(repo.markFailed).toHaveBeenLastCalledWith("100", 1, expect.stringContaining("search"));

    const limited = client({});
    (limited.c.searchAlbums as ReturnType<typeof vi.fn>).mockRejectedValue(
      Object.assign(new Error("x"), { status: 429 }),
    );
    expect(await refreshAlbumBandcamp(ref, { client: limited.c })).toBe("rate_limited");
    expect(repo.markFailed).toHaveBeenLastCalledWith("100", 1, "Bandcamp rate limit; will retry");

    const off = client({});
    (off.c.searchAlbums as ReturnType<typeof vi.fn>).mockRejectedValue(new BandcampDisabledError());
    expect(await refreshAlbumBandcamp(ref, { client: off.c })).toBe("skipped");
    expect(repo.releaseClaim).toHaveBeenCalledTimes(1);

    const odd = client({});
    (odd.c.searchAlbums as ReturnType<typeof vi.fn>).mockRejectedValue("boom");
    expect(await refreshAlbumBandcamp(ref, { client: odd.c })).toBe("failed");
    expect(repo.markFailed).toHaveBeenLastCalledWith("100", 1, "boom");
  });

  it("builds its guarded client from the library's setting when none is given", async () => {
    const real = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new Error("offline");
    });
    repo.getTarget.mockResolvedValue(target());
    expect(await refreshAlbumBandcamp(ref)).toBe("failed");
    expect(real).toHaveBeenCalledTimes(1);
    // The setting is asked again before the request: it now says off.
    settings.isBandcampLookupEnabled.mockResolvedValueOnce(true).mockResolvedValue(false);
    real.mockClear();
    expect(await refreshAlbumBandcamp(ref, { sleep: async () => {}, now: () => 0 })).toBe(
      "skipped",
    );
    expect(real).not.toHaveBeenCalled();
    real.mockRestore();
  });
});

describe("runBandcampRefresh() (#1397)", () => {
  it("does nothing, and sends nothing, when no library has the lookup on", async () => {
    repo.listDue.mockResolvedValue([]);
    const { c } = client({});
    expect(await runBandcampRefresh({ client: c })).toEqual({
      refreshed: 0,
      failed: 0,
      stoppedByRateLimit: false,
    });
    expect(repo.listDue).toHaveBeenCalledWith(7, BANDCAMP_BATCH_SIZE);
    expect(c.searchAlbums).not.toHaveBeenCalled();
    expect(c.albumPage).not.toHaveBeenCalled();
  });

  it("looks up what it can claim, counts failures and stops on a rate limit", async () => {
    repo.listDue.mockResolvedValue([
      { release_id: "1", friend_id: 1 },
      { release_id: "2", friend_id: 1 },
      { release_id: "3", friend_id: 1 },
      { release_id: "4", friend_id: 1 },
      { release_id: "5", friend_id: 1 },
    ]);
    repo.claimRefresh.mockImplementation(async (id: string) => id !== "2");
    repo.getTarget.mockImplementation(async (id: string) => target({ release_id: id }));
    const { c } = client({ [NS]: fixture("album-lp-in-stock.html") });
    (c.searchAlbums as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(SEARCH)
      .mockResolvedValueOnce({ nope: 1 })
      .mockRejectedValueOnce(Object.assign(new Error("x"), { status: 429 }));
    expect(await runBandcampRefresh({ client: c })).toEqual({
      refreshed: 1,
      failed: 2,
      stoppedByRateLimit: true,
    });
    // Album 5 was never reached.
    expect(repo.claimRefresh).toHaveBeenCalledTimes(4);
  });

  it("counts neither a lookup skipped (the setting went off) nor a missing album", async () => {
    repo.listDue.mockResolvedValue([{ release_id: "1", friend_id: 1 }]);
    repo.claimRefresh.mockResolvedValue(true);
    repo.getTarget.mockResolvedValue(null);
    expect(await runBandcampRefresh({ client: client({}).c })).toEqual({
      refreshed: 0,
      failed: 0,
      stoppedByRateLimit: false,
    });
  });

  it("reads BANDCAMP_REFRESH_DAYS, 7 unless it is a positive number", () => {
    expect(bandcampRefreshIntervalDays("14")).toBe(14);
    for (const raw of [undefined, "", "0", "-3", "abc"]) {
      expect(bandcampRefreshIntervalDays(raw)).toBe(7);
    }
  });
});

describe("requestBandcampRefresh() (#1397)", () => {
  it("says what is wrong before claiming anything", async () => {
    market.getOwnership.mockResolvedValueOnce(null);
    expect(await requestBandcampRefresh("100", 1)).toEqual({ kind: "not_found" });
    market.getOwnership.mockResolvedValueOnce("owned");
    expect(await requestBandcampRefresh("100", 1)).toEqual({ kind: "not_wanted" });
    market.getOwnership.mockResolvedValue("wanted");
    settings.isBandcampLookupEnabled.mockResolvedValueOnce(false);
    expect(await requestBandcampRefresh("100", 1)).toEqual({ kind: "disabled" });
    expect(repo.claimRefresh).not.toHaveBeenCalled();
  });

  it("reports a lookup already running, else queues one in the background", async () => {
    market.getOwnership.mockResolvedValue("wanted");
    repo.claimRefresh.mockResolvedValueOnce(false);
    expect(await requestBandcampRefresh("100", 1)).toEqual({ kind: "already_running" });

    repo.claimRefresh.mockResolvedValueOnce(true);
    const { c } = client({ [NS]: fixture("album-lp-in-stock.html") });
    expect(await requestBandcampRefresh("100", 1, { client: c })).toEqual({ kind: "queued" });
    await vi.waitFor(() => expect(repo.saveResult).toHaveBeenCalled());
  });

  it("logs a background failure instead of crashing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    market.getOwnership.mockResolvedValue("wanted");
    repo.claimRefresh.mockResolvedValue(true);
    repo.getTarget.mockRejectedValue(new Error("db down"));
    await requestBandcampRefresh("100", 1, { client: client({}).c });
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith("[album-bandcamp] refresh failed:", "db down"),
    );
    error.mockRestore();
  });
});

const row = (over: Partial<BandcampRow> = {}): BandcampRow => ({
  release_id: "100",
  friend_id: 1,
  status: "matched",
  confirmed: false,
  url: NS,
  title: "Con Todo El Mundo",
  artist: "Khruangbin",
  label: "Dead Oceans",
  packages_known: true,
  vinyl: [
    {
      title: "Black",
      format: "Vinyl LP",
      price: 17.99,
      currency: "USD",
      sold_out: false,
      quantity: 5,
    },
  ],
  digital: { available: true, price: 10, currency: "USD", free: false },
  vinyl_in_stock: true,
  checked_at: new Date("2026-12-01T10:00:00Z"),
  refreshing: false,
  failed: false,
  ...over,
});

describe("decideBandcampMatch() (#1397)", () => {
  it("says what is wrong, and when there is nothing to decide on", async () => {
    market.getOwnership.mockResolvedValueOnce(null);
    expect(await decideBandcampMatch("100", 1, "confirm")).toEqual({ kind: "not_found" });
    market.getOwnership.mockResolvedValueOnce("owned");
    expect(await decideBandcampMatch("100", 1, "confirm")).toEqual({ kind: "not_wanted" });
    market.getOwnership.mockResolvedValue("wanted");
    settings.isBandcampLookupEnabled.mockResolvedValueOnce(false);
    expect(await decideBandcampMatch("100", 1, "reject")).toEqual({ kind: "disabled" });
    repo.confirm.mockResolvedValueOnce(false);
    expect(await decideBandcampMatch("100", 1, "confirm")).toEqual({ kind: "no_match" });
    repo.reject.mockResolvedValueOnce(false);
    expect(await decideBandcampMatch("100", 1, "reject")).toEqual({ kind: "no_match" });
  });

  it("confirms, and rejects, then returns the row as it now is", async () => {
    market.getOwnership.mockResolvedValue("wanted");
    repo.confirm.mockResolvedValue(true);
    repo.getRow.mockResolvedValue(row({ confirmed: true }));
    expect(await decideBandcampMatch("100", 1, "confirm")).toMatchObject({
      kind: "ok",
      bandcamp: { state: "matched", confirmed: true },
    });
    repo.reject.mockResolvedValue(true);
    repo.getRow.mockResolvedValue(row({ status: "none", url: null, vinyl: [], digital: null }));
    expect(await decideBandcampMatch("100", 1, "reject")).toMatchObject({
      kind: "ok",
      bandcamp: { state: "none", url: null },
    });
  });
});

describe("buildAlbumBandcamp() and getAlbumBandcamp() (#1397)", () => {
  const empty = { url: null, vinyl: [], digital: null, vinyl_in_stock: false, confirmed: false };

  it("is empty and not enabled while the setting is off, and reads nothing", async () => {
    settings.isBandcampLookupEnabled.mockResolvedValue(false);
    expect(await getAlbumBandcamp("100", 1, true)).toMatchObject({
      enabled: false,
      state: "not_checked",
      ...empty,
    });
    expect(repo.getRow).not.toHaveBeenCalled();
  });

  it("does not read a row for an album that is not wanted", async () => {
    expect(await getAlbumBandcamp("100", 1, false)).toMatchObject({
      enabled: true,
      state: "not_checked",
    });
    expect(repo.getRow).not.toHaveBeenCalled();
    repo.getRow.mockResolvedValue(row());
    expect(await getAlbumBandcamp("100", 1, true)).toMatchObject({ state: "matched" });
  });

  it("is not checked before a run, and while one is the first", () => {
    expect(buildAlbumBandcamp({ enabled: true, row: null })).toMatchObject({
      state: "not_checked",
      checked_at: null,
      refreshing: false,
    });
    expect(
      buildAlbumBandcamp({
        enabled: true,
        row: row({ status: null, checked_at: null, refreshing: true }),
      }),
    ).toMatchObject({ state: "not_checked", refreshing: true });
  });

  it("is unavailable after a failure, whatever was stored before", () => {
    expect(buildAlbumBandcamp({ enabled: true, row: row({ failed: true }) })).toMatchObject({
      state: "unavailable",
      ...empty,
    });
  });

  it("is none with nothing to show", () => {
    expect(
      buildAlbumBandcamp({ enabled: true, row: row({ status: "none", url: null }) }),
    ).toMatchObject({ state: "none", ...empty });
  });

  it("shows a link but no price for a possible match", () => {
    expect(buildAlbumBandcamp({ enabled: true, row: row({ status: "possible" }) })).toMatchObject({
      state: "possible",
      url: NS,
      title: "Con Todo El Mundo",
      artist: "Khruangbin",
      label: "Dead Oceans",
      vinyl: [],
      digital: null,
      vinyl_in_stock: false,
    });
  });

  it("shows prices, stock and the badge for a match", () => {
    const built = buildAlbumBandcamp({ enabled: true, row: row({ confirmed: true }) });
    expect(built).toMatchObject({
      state: "matched",
      confirmed: true,
      vinyl_in_stock: true,
      checked_at: "2026-12-01T10:00:00.000Z",
    });
    expect(built.vinyl).toHaveLength(1);
    expect(built.digital).toMatchObject({ price: 10 });
  });
});

describe("getBandcampBadges() (#1397)", () => {
  it("asks only about wanted albums of a page", async () => {
    repo.getBadges.mockResolvedValue(new Set(["1:7"]));
    const badges = await getBandcampBadges([
      { release_id: "1", friend_id: 7, ownership: "wanted" },
      { release_id: "2", friend_id: 7, ownership: "owned" },
      { release_id: 3, friend_id: 7, ownership: "wanted" },
      { release_id: "4", friend_id: "7", ownership: "wanted" },
    ]);
    expect(repo.getBadges).toHaveBeenCalledWith([{ release_id: "1", friend_id: 7 }]);
    expect(badges.has("1:7")).toBe(true);
  });
});
