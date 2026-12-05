import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", () => ({ http: (...a: unknown[]) => http(...a) }));

import { getMarketplaceStats, getMasterVersions, getPriceSuggestions } from "../discogsApiClient";

// Responses recorded from the live API (2026-12-05), except the price
// suggestions: the recording account has no seller settings, so the success
// shape is the documented one.
const fixture = (name: string) =>
  JSON.parse(readFileSync(path.join(__dirname, "fixtures", "discogs-market", name), "utf8"));

const failure = (status: number, headers?: Record<string, string>) =>
  Object.assign(new Error(`HTTP ${status}`), { status, headers: new Headers(headers) });

describe("getMarketplaceStats() (#1396)", () => {
  beforeEach(() => vi.resetAllMocks());

  it("reads the count and the lowest price", async () => {
    http.mockResolvedValue(fixture("stats.json"));
    await expect(getMarketplaceStats("249504")).resolves.toEqual({
      numForSale: 118,
      lowestPrice: { value: 0.65, currency: "USD" },
    });
    expect(http.mock.calls[0][0]).toBe("https://api.discogs.com/marketplace/stats/249504");
  });

  it("has no price when nothing is for sale", async () => {
    http.mockResolvedValue(fixture("stats-none-for-sale.json"));
    await expect(getMarketplaceStats("9000011")).resolves.toEqual({
      numForSale: 0,
      lowestPrice: null,
    });
  });

  it("treats a missing count or a malformed price as nothing", async () => {
    http.mockResolvedValue({ lowest_price: { value: "n/a", currency: "USD" } });
    await expect(getMarketplaceStats("1")).resolves.toEqual({ numForSale: 0, lowestPrice: null });
    http.mockResolvedValue(null);
    await expect(getMarketplaceStats("1")).resolves.toEqual({ numForSale: 0, lowestPrice: null });
  });

  it("keeps a price whose currency is missing", async () => {
    http.mockResolvedValue({ num_for_sale: 2, lowest_price: { value: 5 } });
    await expect(getMarketplaceStats("1")).resolves.toEqual({
      numForSale: 2,
      lowestPrice: { value: 5, currency: "" },
    });
  });

  it("is null for a release Discogs no longer has, and throws any other failure", async () => {
    http.mockRejectedValueOnce(failure(404));
    await expect(getMarketplaceStats("999999999")).resolves.toBeNull();
    http.mockRejectedValueOnce(failure(401));
    await expect(getMarketplaceStats("1")).rejects.toThrow("HTTP 401");
  });

  it("waits for Retry-After on a 429 and retries", async () => {
    http.mockRejectedValueOnce(failure(429, { "Retry-After": "7" }));
    http.mockResolvedValueOnce(fixture("stats.json"));
    const sleep = vi.fn(async () => {});
    await getMarketplaceStats("249504", { sleep });
    expect(sleep).toHaveBeenCalledWith(7_000);
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("gives up after the retries when Discogs keeps limiting", async () => {
    http.mockRejectedValue(failure(429));
    const sleep = vi.fn(async () => {});
    await expect(getMarketplaceStats("1", { sleep })).rejects.toMatchObject({ status: 429 });
    expect(http).toHaveBeenCalledTimes(4);
  });
});

describe("getPriceSuggestions() (#1396)", () => {
  beforeEach(() => vi.resetAllMocks());

  it("reads a price per condition", async () => {
    http.mockResolvedValue(fixture("price-suggestions.documented.json"));
    const suggestions = await getPriceSuggestions("249504");
    expect(suggestions?.["Very Good Plus (VG+)"]).toEqual({ value: 22, currency: "USD" });
    expect(Object.keys(suggestions ?? {})).toHaveLength(8);
  });

  it("drops entries that are not prices, and is null when none are", async () => {
    http.mockResolvedValueOnce({ "Mint (M)": { value: 9, currency: "USD" }, junk: "x" });
    await expect(getPriceSuggestions("1")).resolves.toEqual({
      "Mint (M)": { value: 9, currency: "USD" },
    });
    http.mockResolvedValueOnce({ junk: "x" });
    await expect(getPriceSuggestions("1")).resolves.toBeNull();
    http.mockResolvedValueOnce(null);
    await expect(getPriceSuggestions("1")).resolves.toBeNull();
  });

  it("is 'no suggestion', not an error, without seller settings (404) or on any other failure", async () => {
    http.mockRejectedValueOnce(
      Object.assign(failure(404), { data: fixture("price-suggestions-no-seller-settings.json") }),
    );
    await expect(getPriceSuggestions("249504")).resolves.toBeNull();
    http.mockRejectedValueOnce(failure(403));
    await expect(getPriceSuggestions("249504")).resolves.toBeNull();
    http.mockRejectedValueOnce(failure(500));
    await expect(getPriceSuggestions("249504")).resolves.toBeNull();
  });

  it("still throws a rate limit that outlasts the retries, so the run stops", async () => {
    http.mockRejectedValue(failure(429));
    const sleep = vi.fn(async () => {});
    await expect(getPriceSuggestions("1", { sleep })).rejects.toMatchObject({ status: 429 });
  });
});

describe("getMasterVersions() (#1396)", () => {
  beforeEach(() => vi.resetAllMocks());

  it("asks for the newest vinyl versions, one page", async () => {
    http.mockResolvedValue(fixture("master-versions.json"));
    const versions = await getMasterVersions(96559);
    expect(versions?.map((v) => v.id)).toEqual([35207593, 19966054, 11177727, 1]);
    expect(http.mock.calls[0][0]).toBe(
      "https://api.discogs.com/masters/96559/versions?format=Vinyl&sort=released&sort_order=desc&per_page=100",
    );
  });

  it("is an empty list when the response has no versions", async () => {
    http.mockResolvedValue({ pagination: {} });
    await expect(getMasterVersions("5")).resolves.toEqual([]);
    http.mockResolvedValue(null);
    await expect(getMasterVersions("5")).resolves.toEqual([]);
  });

  it("is null for a master that is gone, and throws any other failure", async () => {
    http.mockRejectedValueOnce(failure(404));
    await expect(getMasterVersions("5")).resolves.toBeNull();
    http.mockRejectedValueOnce(failure(500));
    await expect(getMasterVersions("5")).rejects.toThrow("HTTP 500");
  });
});
