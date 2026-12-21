import type { AlbumBandcamp } from "@groovenet/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  getWantedTarget: vi.fn(),
  listDue: vi.fn(),
  claimRefresh: vi.fn(),
  markFailed: vi.fn(),
  releaseClaim: vi.fn(),
  saveRun: vi.fn(),
  getSummary: vi.fn(),
  getOwnership: vi.fn(),
  getSummaries: vi.fn(),
}));
const settings = vi.hoisted(() => ({ isMarketTrackingEnabled: vi.fn() }));
const discogs = vi.hoisted(() => ({
  getMasterVersions: vi.fn(),
  getMarketplaceStats: vi.fn(),
  getPriceSuggestions: vi.fn(),
  hasDiscogsToken: vi.fn(),
}));

vi.mock("@/server/repositories/albumMarketRepository", () => ({ albumMarketRepository: repo }));
vi.mock("@/server/repositories/librarySettingsRepository", () => ({
  librarySettingsRepository: settings,
}));
vi.mock("@/server/services/discogsApiClient", () => discogs);
const triggers = vi.hoisted(() => ({ notifyWantlistPrice: vi.fn() }));
vi.mock("@/server/notifications/triggers", () => triggers);
const bandcampService = vi.hoisted(() => ({
  getAlbumBandcamp: vi.fn(),
  runBandcampRefresh: vi.fn(),
}));
vi.mock("@/server/services/albumBandcampService", () => bandcampService);

import {
  MARKET_BATCH_SIZE,
  MARKET_PACE_MS,
  buildAlbumMarket,
  getAlbumMarket,
  getMarketSummaries,
  marketRefreshIntervalDays,
  refreshAlbumMarket,
  refreshResponse,
  requestMarketRefresh,
  resetMarketPacing,
  runMarketRefresh,
  DISCOGS_SELLER_SETTINGS_URL,
  startMarketRefresh,
} from "../albumMarketService";

const NOW = new Date("2026-12-05T12:00:00Z");
const target = { release_id: "100", friend_id: 1, master_id: "55" };

const stats = (numForSale: number, value: number | null, currency = "USD") => ({
  numForSale,
  lowestPrice: value == null ? null : { value, currency },
});

const version = (id: number, released: string, extra = {}) => ({
  id,
  released,
  major_formats: ["Vinyl"],
  format: "LP",
  label: `L${id}`,
  country: "UK",
  ...extra,
});

/** A clock that moves only when the job sleeps, so pacing is observable. */
function fakeClock() {
  let at = NOW.getTime();
  const sleeps: number[] = [];
  return {
    sleeps,
    deps: {
      now: () => new Date(at),
      sleep: async (ms: number) => {
        sleeps.push(ms);
        at += ms;
      },
    },
  };
}

const bandcampOff: AlbumBandcamp = {
  enabled: false,
  refreshing: false,
  checked_at: null,
  state: "not_checked",
  url: null,
  title: null,
  artist: null,
  label: null,
  confirmed: false,
  packages_known: true,
  vinyl: [],
  digital: null,
  vinyl_in_stock: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  resetMarketPacing();
  bandcampService.getAlbumBandcamp.mockResolvedValue(bandcampOff);
  bandcampService.runBandcampRefresh.mockResolvedValue({
    refreshed: 0,
    failed: 0,
    stoppedByRateLimit: false,
  });
  settings.isMarketTrackingEnabled.mockResolvedValue(true);
  discogs.hasDiscogsToken.mockReturnValue(true);
  repo.saveRun.mockResolvedValue(undefined);
  repo.markFailed.mockResolvedValue(undefined);
  repo.releaseClaim.mockResolvedValue(undefined);
});

describe("marketRefreshIntervalDays()", () => {
  it("is a week unless set to a positive number", () => {
    expect(marketRefreshIntervalDays(undefined)).toBe(7);
    expect(marketRefreshIntervalDays("")).toBe(7);
    expect(marketRefreshIntervalDays("abc")).toBe(7);
    expect(marketRefreshIntervalDays("0")).toBe(7);
    expect(marketRefreshIntervalDays("-3")).toBe(7);
    expect(marketRefreshIntervalDays("14")).toBe(14);
    expect(marketRefreshIntervalDays("0.5")).toBe(0.5);
  });

  it("reads DISCOGS_MARKET_REFRESH_DAYS by default", () => {
    vi.stubEnv("DISCOGS_MARKET_REFRESH_DAYS", "3");
    expect(marketRefreshIntervalDays()).toBe(3);
    vi.unstubAllEnvs();
  });
});

describe("refreshAlbumMarket() (#1396)", () => {
  it("makes no request at all when the library's setting is off", async () => {
    settings.isMarketTrackingEnabled.mockResolvedValue(false);
    await expect(refreshAlbumMarket(target, fakeClock().deps)).resolves.toBe("disabled");
    expect(discogs.getMasterVersions).not.toHaveBeenCalled();
    expect(discogs.getMarketplaceStats).not.toHaveBeenCalled();
    expect(discogs.getPriceSuggestions).not.toHaveBeenCalled();
    expect(repo.saveRun).not.toHaveBeenCalled();
    expect(repo.releaseClaim).toHaveBeenCalledWith("100", 1);
  });

  it("looks at the wanted release and the others, and saves one snapshot each plus the summary", async () => {
    discogs.getMasterVersions.mockResolvedValue([
      version(100, "1990"),
      version(201, "2023"),
      version(202, "2005"),
      version(203, "2024", { major_formats: ["CD"], format: "CD" }),
    ]);
    discogs.getMarketplaceStats.mockImplementation(async (id: string) =>
      id === "100" ? stats(2, 80) : id === "201" ? stats(5, 25) : stats(1, 60),
    );
    discogs.getPriceSuggestions.mockResolvedValue({
      "Very Good Plus (VG+)": { value: 90, currency: "USD" },
    });
    const clock = fakeClock();

    await expect(refreshAlbumMarket(target, clock.deps)).resolves.toBe("refreshed");

    expect(discogs.getMasterVersions).toHaveBeenCalledWith("55", { sleep: clock.deps.sleep });
    expect(discogs.getMarketplaceStats.mock.calls.map((c) => c[0])).toEqual(["100", "201", "202"]);
    expect(discogs.getPriceSuggestions).toHaveBeenCalledTimes(1);
    expect(discogs.getPriceSuggestions.mock.calls[0][0]).toBe("100");

    const [releaseId, friendId, snapshots, summary] = repo.saveRun.mock.calls[0];
    expect([releaseId, friendId]).toEqual(["100", 1]);
    expect(snapshots.map((s: { release_id: string }) => s.release_id)).toEqual([
      "100",
      "201",
      "202",
    ]);
    expect(snapshots[0].suggested_prices).toEqual({
      "Very Good Plus (VG+)": { value: 90, currency: "USD" },
    });
    expect(snapshots[1]).toMatchObject({
      master_id: "55",
      num_for_sale: 5,
      lowest_price: 25,
      currency: "USD",
      suggested_prices: null,
      year: 2023,
      label: "L201",
      country: "UK",
    });
    expect(summary).toMatchObject({
      master_id: "55",
      this_num_for_sale: 2,
      this_lowest_price: 80,
      suggested_vg_plus: 90,
      suggested_currency: "USD",
      repress_available: true,
      deal: true,
      pressings_checked: 3,
      other: { release_id: "201", year: 2023, lowest_price: 25, num_for_sale: 5 },
    });
    expect(repo.markFailed).not.toHaveBeenCalled();
  });

  it("paces its requests to one about every 1.1 seconds", async () => {
    discogs.getMasterVersions.mockResolvedValue([version(100, "1990"), version(201, "2023")]);
    discogs.getMarketplaceStats.mockResolvedValue(stats(1, 10));
    discogs.getPriceSuggestions.mockResolvedValue(null);
    const clock = fakeClock();
    await refreshAlbumMarket(target, clock.deps);
    // versions, stats ×2, suggestions: four requests, a gap before each but the first.
    expect(clock.sleeps).toEqual([MARKET_PACE_MS, MARKET_PACE_MS, MARKET_PACE_MS]);
  });

  it("treats a missing price suggestion as none: no deal, no error", async () => {
    discogs.getMasterVersions.mockResolvedValue([version(100, "1990")]);
    discogs.getMarketplaceStats.mockResolvedValue(stats(3, 12));
    discogs.getPriceSuggestions.mockResolvedValue(null);
    await expect(refreshAlbumMarket(target, fakeClock().deps)).resolves.toBe("refreshed");
    const summary = repo.saveRun.mock.calls[0][3];
    expect(summary).toMatchObject({
      suggested_vg_plus: null,
      suggested_currency: null,
      deal: false,
      other: null,
    });
    expect(repo.saveRun.mock.calls[0][2][0].suggested_prices).toBeNull();
  });

  it("looks up only its own release when the album has no master", async () => {
    discogs.getMarketplaceStats.mockResolvedValue(stats(0, null));
    discogs.getPriceSuggestions.mockResolvedValue(null);
    await refreshAlbumMarket({ ...target, master_id: null }, fakeClock().deps);
    expect(discogs.getMasterVersions).not.toHaveBeenCalled();
    expect(discogs.getMarketplaceStats).toHaveBeenCalledTimes(1);
    expect(repo.saveRun.mock.calls[0][3]).toMatchObject({
      this_num_for_sale: 0,
      this_lowest_price: null,
      this_currency: null,
      pressings_checked: 1,
    });
  });

  it("falls back to the release alone when the master is gone, and counts a vanished release as nothing for sale", async () => {
    discogs.getMasterVersions.mockResolvedValue(null);
    discogs.getMarketplaceStats.mockResolvedValue(null);
    discogs.getPriceSuggestions.mockResolvedValue(null);
    await refreshAlbumMarket(target, fakeClock().deps);
    expect(discogs.getMarketplaceStats).toHaveBeenCalledTimes(1);
    expect(repo.saveRun.mock.calls[0][3]).toMatchObject({
      this_num_for_sale: 0,
      this_lowest_price: null,
    });
  });

  it("stops and reports a rate limit that outlasts the client's retries", async () => {
    discogs.getMasterVersions.mockResolvedValue([version(100, "1990"), version(201, "2023")]);
    discogs.getMarketplaceStats
      .mockResolvedValueOnce(stats(1, 10))
      .mockRejectedValueOnce(Object.assign(new Error("HTTP 429"), { status: 429 }));
    await expect(refreshAlbumMarket(target, fakeClock().deps)).resolves.toBe("rate_limited");
    expect(repo.saveRun).not.toHaveBeenCalled();
    expect(repo.markFailed).toHaveBeenCalledWith("100", 1, "Discogs rate limit; will retry");
  });

  it("records any other failure and carries on to the next album", async () => {
    discogs.getMasterVersions.mockRejectedValue(new Error("HTTP 500"));
    await expect(refreshAlbumMarket(target, fakeClock().deps)).resolves.toBe("failed");
    expect(repo.markFailed).toHaveBeenCalledWith("100", 1, "HTTP 500");
    discogs.getMasterVersions.mockRejectedValue("boom");
    await refreshAlbumMarket(target, fakeClock().deps);
    expect(repo.markFailed).toHaveBeenLastCalledWith("100", 1, "boom");
  });

  it("uses the real clock and sleep when none are given", async () => {
    vi.useFakeTimers();
    try {
      discogs.getMarketplaceStats.mockResolvedValue(stats(1, 10));
      discogs.getPriceSuggestions.mockResolvedValue(null);
      const run = refreshAlbumMarket({ ...target, master_id: null });
      await vi.advanceTimersByTimeAsync(MARKET_PACE_MS * 3);
      await expect(run).resolves.toBe("refreshed");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("price banners (#1578)", () => {
  const withSuggestion = (value = 90) =>
    discogs.getPriceSuggestions.mockResolvedValue({
      "Very Good Plus (VG+)": { value, currency: "USD" },
    });
  const wanted = { ...target, master_id: null, title: "Blue Lines", artist: "Massive Attack" };

  it("hands the scheduled job's refresh result to the notifier, with the VG+ suggestion as the target", async () => {
    discogs.getMarketplaceStats.mockResolvedValue(stats(2, 80));
    withSuggestion();
    const notifyPriceHit = vi.fn().mockResolvedValue(true);
    await expect(refreshAlbumMarket(wanted, { ...fakeClock().deps, notifyPriceHit })).resolves.toBe(
      "refreshed",
    );
    expect(notifyPriceHit).toHaveBeenCalledWith({
      releaseId: "100",
      friendId: 1,
      title: "Blue Lines",
      artist: "Massive Attack",
      lowestPrice: 80,
      numForSale: 2,
      currency: "USD",
      target: { value: 90, currency: "USD" },
    });
  });

  it("falls back to the release id as the title, and no target without a suggestion", async () => {
    discogs.getMarketplaceStats.mockResolvedValue(stats(0, null));
    discogs.getPriceSuggestions.mockResolvedValue(null);
    const notifyPriceHit = vi.fn();
    await refreshAlbumMarket(target, { ...fakeClock().deps, notifyPriceHit });
    expect(notifyPriceHit).toHaveBeenCalledWith(
      expect.objectContaining({ title: "100", artist: null, target: null, lowestPrice: null }),
    );
  });

  it("never notifies without the scheduled job's callback: the album page's refresh path", async () => {
    discogs.getMarketplaceStats.mockResolvedValue(stats(2, 10));
    withSuggestion();
    repo.getOwnership.mockResolvedValue("wanted");
    repo.getWantedTarget.mockResolvedValue(wanted);
    repo.claimRefresh.mockResolvedValue(true);
    await refreshAlbumMarket(wanted, fakeClock().deps);
    await requestMarketRefresh("100", 1, fakeClock().deps);
    await vi.waitFor(() => expect(repo.saveRun).toHaveBeenCalledTimes(2));
    expect(triggers.notifyWantlistPrice).not.toHaveBeenCalled();
  });

  it("the scheduled job passes the real notifier", async () => {
    repo.listDue.mockResolvedValue([wanted]);
    repo.claimRefresh.mockResolvedValue(true);
    discogs.getMarketplaceStats.mockResolvedValue(stats(1, 10));
    withSuggestion();
    await runMarketRefresh(fakeClock().deps);
    expect(triggers.notifyWantlistPrice).toHaveBeenCalledWith(
      expect.objectContaining({ releaseId: "100", lowestPrice: 10 }),
    );
  });

  it("keeps the saved refresh when the banner cannot be queued", async () => {
    discogs.getMarketplaceStats.mockResolvedValue(stats(1, 10));
    withSuggestion();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const notifyPriceHit = vi.fn().mockRejectedValue(new Error("db down"));
    await expect(refreshAlbumMarket(wanted, { ...fakeClock().deps, notifyPriceHit })).resolves.toBe(
      "refreshed",
    );
    expect(repo.markFailed).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith("[album-market] price banner failed:", "db down");
  });

  it("does not notify for a refresh that failed", async () => {
    discogs.getMarketplaceStats.mockRejectedValue(new Error("HTTP 500"));
    const notifyPriceHit = vi.fn();
    await expect(refreshAlbumMarket(wanted, { ...fakeClock().deps, notifyPriceHit })).resolves.toBe(
      "failed",
    );
    expect(notifyPriceHit).not.toHaveBeenCalled();
  });
});

describe("runMarketRefresh() (#1396)", () => {
  it("does nothing without a Discogs token", async () => {
    discogs.hasDiscogsToken.mockReturnValue(false);
    await expect(runMarketRefresh()).resolves.toEqual({
      refreshed: 0,
      failed: 0,
      stoppedByRateLimit: false,
      withSuggestions: 0,
    });
    expect(repo.listDue).not.toHaveBeenCalled();
  });

  it("makes no Discogs request when no library has the setting on (nothing is due)", async () => {
    repo.listDue.mockResolvedValue([]);
    await runMarketRefresh(fakeClock().deps);
    expect(repo.listDue).toHaveBeenCalledWith(7, MARKET_BATCH_SIZE);
    expect(discogs.getMasterVersions).not.toHaveBeenCalled();
    expect(discogs.getMarketplaceStats).not.toHaveBeenCalled();
    expect(discogs.getPriceSuggestions).not.toHaveBeenCalled();
  });

  it("refreshes what is due, skips an album someone else claimed, and counts failures", async () => {
    const due = [
      { release_id: "1", friend_id: 1, master_id: null },
      { release_id: "2", friend_id: 1, master_id: null },
      { release_id: "3", friend_id: 1, master_id: null },
    ];
    repo.listDue.mockResolvedValue(due);
    repo.claimRefresh.mockImplementation(async (id: string) => id !== "2");
    discogs.getMarketplaceStats
      .mockResolvedValueOnce(stats(1, 10))
      .mockRejectedValueOnce(new Error("HTTP 500"));
    discogs.getPriceSuggestions.mockResolvedValue(null);
    const result = await runMarketRefresh(fakeClock().deps);
    expect(result).toEqual({
      refreshed: 1,
      failed: 1,
      stoppedByRateLimit: false,
      withSuggestions: 0,
    });
    expect(repo.claimRefresh.mock.calls.map((c) => c[0])).toEqual(["1", "2", "3"]);
  });

  describe("price suggestion warning (#1558)", () => {
    const due = [
      { release_id: "1", friend_id: 1, master_id: null },
      { release_id: "2", friend_id: 1, master_id: null },
    ];
    beforeEach(() => {
      repo.listDue.mockResolvedValue(due);
      repo.claimRefresh.mockResolvedValue(true);
      discogs.getMarketplaceStats.mockResolvedValue(stats(1, 10));
    });
    afterEach(() => vi.restoreAllMocks());

    it("warns once per run, not per album, when no album got a suggestion", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      discogs.getPriceSuggestions.mockResolvedValue(null);
      const result = await runMarketRefresh(fakeClock().deps);
      expect(result.withSuggestions).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0][0]);
      expect(line).toContain("2 refreshed albums");
      expect(line).toContain("wantlist price banners and the VG+ suggestion are off");
      expect(line).toContain(DISCOGS_SELLER_SETTINGS_URL);
    });

    it("does not warn when at least one album got a suggestion", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      discogs.getPriceSuggestions
        .mockResolvedValueOnce({ "Very Good Plus (VG+)": { value: 20, currency: "USD" } })
        .mockResolvedValueOnce(null);
      const result = await runMarketRefresh(fakeClock().deps);
      expect(result.withSuggestions).toBe(1);
      expect(warn).not.toHaveBeenCalled();
    });

    it("does not warn when nothing was refreshed", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      discogs.getMarketplaceStats.mockRejectedValue(new Error("HTTP 500"));
      await runMarketRefresh(fakeClock().deps);
      expect(warn).not.toHaveBeenCalled();
    });
  });

  it("stops the whole batch at a rate limit", async () => {
    repo.listDue.mockResolvedValue([
      { release_id: "1", friend_id: 1, master_id: null },
      { release_id: "2", friend_id: 1, master_id: null },
    ]);
    repo.claimRefresh.mockResolvedValue(true);
    discogs.getMarketplaceStats.mockRejectedValue(
      Object.assign(new Error("HTTP 429"), { status: 429 }),
    );
    const result = await runMarketRefresh(fakeClock().deps);
    expect(result).toEqual({
      refreshed: 0,
      failed: 1,
      stoppedByRateLimit: true,
      withSuggestions: 0,
    });
    expect(repo.claimRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not count an album whose setting went off meanwhile", async () => {
    repo.listDue.mockResolvedValue([{ release_id: "1", friend_id: 1, master_id: null }]);
    repo.claimRefresh.mockResolvedValue(true);
    settings.isMarketTrackingEnabled.mockResolvedValue(false);
    const result = await runMarketRefresh(fakeClock().deps);
    expect(result).toEqual({
      refreshed: 0,
      failed: 0,
      stoppedByRateLimit: false,
      withSuggestions: 0,
    });
    expect(discogs.getMarketplaceStats).not.toHaveBeenCalled();
  });
});

describe("startMarketRefresh()", () => {
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as { __groovenetMarketRefresh?: boolean }).__groovenetMarketRefresh;
  });

  it("runs after a short delay and then hourly, once however often it is started", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    repo.listDue.mockResolvedValue([{ release_id: "1", friend_id: 1, master_id: null }]);
    repo.claimRefresh.mockResolvedValue(true);
    discogs.getMarketplaceStats.mockRejectedValueOnce(
      Object.assign(new Error("HTTP 429"), { status: 429 }),
    );

    startMarketRefresh();
    startMarketRefresh();
    expect(log).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(repo.listDue).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("failed 1 (rate limited)"));

    repo.listDue.mockRejectedValueOnce(new Error("db down"));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(error).toHaveBeenCalledWith("[album-market] run failed:", "db down");
    log.mockRestore();
    error.mockRestore();
  });

  it("logs what a successful run refreshed", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    repo.listDue.mockResolvedValue([{ release_id: "1", friend_id: 1, master_id: null }]);
    repo.claimRefresh.mockResolvedValue(true);
    discogs.getMarketplaceStats.mockResolvedValue(stats(1, 10));
    discogs.getPriceSuggestions.mockResolvedValue(null);
    startMarketRefresh();
    await vi.advanceTimersByTimeAsync(2 * 60_000 + MARKET_PACE_MS * 4);
    expect(log).toHaveBeenCalledWith("[album-market] refreshed 1, failed 0");
    log.mockRestore();
  });

  it("then runs the Bandcamp pass, logs it and survives its failure (#1397)", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    repo.listDue.mockResolvedValue([]);
    bandcampService.runBandcampRefresh.mockResolvedValueOnce({
      refreshed: 2,
      failed: 1,
      stoppedByRateLimit: true,
    });
    startMarketRefresh();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(log).toHaveBeenCalledWith("[album-bandcamp] refreshed 2, failed 1 (rate limited)");

    bandcampService.runBandcampRefresh.mockResolvedValueOnce({
      refreshed: 1,
      failed: 0,
      stoppedByRateLimit: false,
    });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(log).toHaveBeenCalledWith("[album-bandcamp] refreshed 1, failed 0");

    bandcampService.runBandcampRefresh.mockRejectedValueOnce(new Error("db down"));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(error).toHaveBeenCalledWith("[album-bandcamp] run failed:", "db down");
    log.mockRestore();
    error.mockRestore();
  });

  it("logs nothing for a quiet run, and skips a tick while one is still running", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    let release: (v: unknown[]) => void = () => {};
    repo.listDue.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    startMarketRefresh();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(repo.listDue).toHaveBeenCalledTimes(1);
    release([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveBeenCalledTimes(1); // only "started"
    log.mockRestore();
  });
});

describe("requestMarketRefresh() (#1396)", () => {
  const wanted = { release_id: "100", friend_id: 1, master_id: null };

  it("says what is wrong before claiming anything", async () => {
    repo.getOwnership.mockResolvedValueOnce(null);
    await expect(requestMarketRefresh("100", 1)).resolves.toEqual({ kind: "not_found" });
    repo.getOwnership.mockResolvedValueOnce("owned");
    await expect(requestMarketRefresh("100", 1)).resolves.toEqual({ kind: "not_wanted" });

    repo.getOwnership.mockResolvedValue("wanted");
    settings.isMarketTrackingEnabled.mockResolvedValueOnce(false);
    await expect(requestMarketRefresh("100", 1)).resolves.toEqual({ kind: "disabled" });

    discogs.hasDiscogsToken.mockReturnValueOnce(false);
    await expect(requestMarketRefresh("100", 1)).resolves.toEqual({ kind: "no_token" });

    repo.getWantedTarget.mockResolvedValueOnce(null);
    await expect(requestMarketRefresh("100", 1)).resolves.toEqual({ kind: "not_wanted" });
    expect(repo.claimRefresh).not.toHaveBeenCalled();
    expect(discogs.getMarketplaceStats).not.toHaveBeenCalled();
  });

  it("reports a refresh already running without starting another", async () => {
    repo.getOwnership.mockResolvedValue("wanted");
    repo.getWantedTarget.mockResolvedValue(wanted);
    repo.claimRefresh.mockResolvedValue(false);
    await expect(requestMarketRefresh("100", 1)).resolves.toEqual({ kind: "already_running" });
    expect(discogs.getMarketplaceStats).not.toHaveBeenCalled();
  });

  it("claims the album and refreshes it in the background", async () => {
    repo.getOwnership.mockResolvedValue("wanted");
    repo.getWantedTarget.mockResolvedValue(wanted);
    repo.claimRefresh.mockResolvedValue(true);
    discogs.getMarketplaceStats.mockResolvedValue(stats(1, 10));
    discogs.getPriceSuggestions.mockResolvedValue(null);
    const clock = fakeClock();
    await expect(requestMarketRefresh("100", 1, clock.deps)).resolves.toEqual({ kind: "queued" });
    await vi.waitFor(() => expect(repo.saveRun).toHaveBeenCalledTimes(1));
  });

  it("logs a background failure instead of throwing it", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    repo.getOwnership.mockResolvedValue("wanted");
    repo.getWantedTarget.mockResolvedValue(wanted);
    repo.claimRefresh.mockResolvedValue(true);
    settings.isMarketTrackingEnabled
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("db down"));
    await requestMarketRefresh("100", 1, fakeClock().deps);
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith("[album-market] refresh failed:", "db down"),
    );
    error.mockRestore();
  });

  it("maps only the started results to a response body", () => {
    expect(refreshResponse({ kind: "queued" })).toEqual({ status: "queued" });
    expect(refreshResponse({ kind: "already_running" })).toEqual({ status: "already_running" });
    expect(refreshResponse({ kind: "disabled" })).toBeNull();
  });
});

describe("getAlbumMarket() and buildAlbumMarket()", () => {
  const row = {
    release_id: "100",
    friend_id: 1,
    master_id: "55",
    this_num_for_sale: 2,
    this_lowest_price: 80,
    this_currency: "USD",
    suggested_vg_plus: 90,
    suggested_currency: "USD",
    other: {
      release_id: "201",
      year: 2023,
      label: "L201",
      country: "UK",
      format: "LP",
      num_for_sale: 5,
      lowest_price: 25,
      currency: "USD",
    },
    repress_available: true,
    deal: true,
    pressings_checked: 3,
    checked_at: new Date("2026-12-01T10:00:00Z"),
    refreshing: false,
    last_error: null,
  };

  it("is null for an album that doesn't exist", async () => {
    repo.getOwnership.mockResolvedValue(null);
    await expect(getAlbumMarket("1", 1)).resolves.toBeNull();
  });

  it("builds the panel from the stored summary, leading with the other pressing when it is much cheaper", async () => {
    repo.getOwnership.mockResolvedValue("wanted");
    repo.getSummary.mockResolvedValue(row);
    const market = await getAlbumMarket("100", 1);
    expect(market).toMatchObject({
      enabled: true,
      wanted: true,
      refreshing: false,
      checked_at: "2026-12-01T10:00:00.000Z",
      suggested_vg_plus: 90,
      cheapest_other_first: true,
      repress_available: true,
      deal: true,
      pressings_checked: 3,
      master_sell_url: "https://www.discogs.com/sell/list?master_id=55&format=Vinyl",
      this_pressing: {
        release_id: "100",
        num_for_sale: 2,
        lowest_price: 80,
        sell_url: "https://www.discogs.com/sell/release/100",
      },
      cheapest_other: {
        release_id: "201",
        year: 2023,
        sell_url: "https://www.discogs.com/sell/release/201",
      },
    });
  });

  it("reads nothing when the setting is off, or the album is not wanted", async () => {
    repo.getOwnership.mockResolvedValue("wanted");
    settings.isMarketTrackingEnabled.mockResolvedValue(false);
    const off = await getAlbumMarket("100", 1);
    expect(off).toMatchObject({ enabled: false, wanted: true, this_pressing: null });
    expect(repo.getSummary).not.toHaveBeenCalled();

    settings.isMarketTrackingEnabled.mockResolvedValue(true);
    repo.getOwnership.mockResolvedValue("owned");
    const owned = await getAlbumMarket("100", 1);
    expect(owned).toMatchObject({ enabled: true, wanted: false, this_pressing: null });
    expect(owned?.bandcamp).toEqual(bandcampOff);
    expect(bandcampService.getAlbumBandcamp).toHaveBeenLastCalledWith("100", 1, false);
    expect(repo.getSummary).not.toHaveBeenCalled();
  });

  it("is empty before the first run, and says a refresh is running", () => {
    const claimed = { ...row, checked_at: null, refreshing: true };
    expect(
      buildAlbumMarket({
        releaseId: "100",
        friendId: 1,
        enabled: true,
        wanted: true,
        row: claimed,
        bandcamp: bandcampOff,
      }),
    ).toMatchObject({
      refreshing: true,
      checked_at: null,
      this_pressing: null,
      cheapest_other: null,
      cheapest_other_first: false,
      repress_available: false,
      deal: false,
      pressings_checked: 0,
      master_sell_url: null,
      suggested_vg_plus: null,
    });
    expect(
      buildAlbumMarket({
        releaseId: "100",
        friendId: 1,
        enabled: true,
        wanted: true,
        row: null,
        bandcamp: bandcampOff,
      }),
    ).toMatchObject({ refreshing: false, checked_at: null, this_pressing: null });
  });

  it("has no other pressing or master link when the run found none", () => {
    const market = buildAlbumMarket({
      releaseId: "100",
      friendId: 1,
      enabled: true,
      wanted: true,
      row: { ...row, other: null, master_id: null, this_num_for_sale: null },
      bandcamp: bandcampOff,
    });
    expect(market.cheapest_other).toBeNull();
    expect(market.cheapest_other_first).toBe(false);
    expect(market.master_sell_url).toBeNull();
    expect(market.this_pressing?.num_for_sale).toBe(0);
  });
});

describe("getMarketSummaries()", () => {
  it("looks up only the wanted albums of a page", async () => {
    repo.getSummaries.mockResolvedValue(
      new Map([
        [
          "100:1",
          {
            this_num_for_sale: 4,
            this_lowest_price: 12.5,
            this_currency: "USD",
            repress_available: true,
            deal: false,
            checked_at: new Date("2026-12-01T10:00:00Z"),
          },
        ],
        [
          "101:1",
          {
            this_num_for_sale: null,
            this_lowest_price: null,
            this_currency: null,
            repress_available: false,
            deal: false,
            checked_at: new Date("2026-12-02T10:00:00Z"),
          },
        ],
      ]),
    );
    const out = await getMarketSummaries([
      { release_id: "100", friend_id: 1, ownership: "wanted" },
      { release_id: "101", friend_id: 1, ownership: "wanted" },
      { release_id: "7", friend_id: 1, ownership: "owned" },
      { release_id: 8, friend_id: 1, ownership: "wanted" },
      { release_id: "9", ownership: "wanted" },
    ]);
    expect(repo.getSummaries).toHaveBeenCalledWith([
      { release_id: "100", friend_id: 1 },
      { release_id: "101", friend_id: 1 },
    ]);
    expect(out.get("100:1")).toEqual({
      num_for_sale: 4,
      lowest_price: 12.5,
      currency: "USD",
      repress_available: true,
      deal: false,
      checked_at: "2026-12-01T10:00:00.000Z",
    });
    expect(out.get("101:1")?.num_for_sale).toBe(0);
  });
});
