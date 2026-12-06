import { describe, expect, it } from "vitest";
import {
  ALBUM_MARKET_SORTS,
  albumBandcampDecisionSchema,
  albumBandcampSchema,
  albumMarketJsonSchemas,
  albumMarketQuerySchema,
  albumMarketRefreshResponseSchema,
  albumMarketSchema,
  albumMarketSummarySchema,
} from "./albumMarket.js";
import { albumSchema } from "./albums.js";

const pressing = {
  release_id: "100",
  year: 2023,
  label: "Label",
  country: "UK",
  format: "LP",
  num_for_sale: 3,
  lowest_price: 12.5,
  currency: "USD",
  sell_url: "https://www.discogs.com/sell/release/100",
};

const bandcamp = {
  enabled: true,
  refreshing: false,
  checked_at: "2026-12-02T10:00:00.000Z",
  state: "matched",
  url: "https://band.bandcamp.com/album/a",
  title: "A",
  artist: "Band",
  label: null,
  confirmed: false,
  packages_known: true,
  vinyl: [
    {
      title: "Black",
      format: "Vinyl LP",
      price: 20,
      currency: "USD",
      sold_out: false,
      quantity: 4,
    },
  ],
  digital: { available: true, price: 7, currency: "USD", free: false },
  vinyl_in_stock: true,
};

const market = {
  bandcamp,
  release_id: "100",
  friend_id: 1,
  enabled: true,
  wanted: true,
  refreshing: false,
  checked_at: "2026-12-01T10:00:00.000Z",
  this_pressing: pressing,
  suggested_vg_plus: 20,
  suggested_currency: "USD",
  cheapest_other: null,
  cheapest_other_first: false,
  repress_available: false,
  deal: true,
  pressings_checked: 1,
  master_sell_url: null,
};

describe("album market contracts (#1396)", () => {
  it("coerces the query's friend_id and rejects a missing or non-positive one", () => {
    expect(albumMarketQuerySchema.parse({ friend_id: "6" })).toEqual({ friend_id: 6 });
    expect(albumMarketQuerySchema.safeParse({}).success).toBe(false);
    expect(albumMarketQuerySchema.safeParse({ friend_id: "0" }).success).toBe(false);
  });

  it("validates the panel's data, with or without a run", () => {
    expect(albumMarketSchema.parse(market)).toEqual(market);
    const empty = { ...market, this_pressing: null, checked_at: null, suggested_vg_plus: null };
    expect(albumMarketSchema.parse(empty).this_pressing).toBeNull();
    expect(albumMarketSchema.safeParse({ ...market, enabled: "yes" }).success).toBe(false);
    expect(
      albumMarketSchema.safeParse({ ...market, this_pressing: { ...pressing, num_for_sale: -1 } })
        .success,
    ).toBe(false);
  });

  it("validates the list summary, and an album carries it optionally", () => {
    const summary = {
      num_for_sale: 3,
      lowest_price: null,
      currency: null,
      repress_available: true,
      deal: false,
      checked_at: "2026-12-01T10:00:00.000Z",
    };
    expect(albumMarketSummarySchema.parse(summary)).toEqual(summary);
    const album = { release_id: "1", title: "T", artist: "A", friend_id: 1 };
    expect(albumSchema.parse({ ...album, market: summary }).market).toEqual(summary);
    expect(albumSchema.parse({ ...album, market: null }).market).toBeNull();
    expect(albumSchema.parse(album).market).toBeUndefined();
  });

  it("answers a refresh with queued or already_running", () => {
    expect(albumMarketRefreshResponseSchema.parse({ status: "queued" })).toEqual({
      status: "queued",
    });
    expect(albumMarketRefreshResponseSchema.safeParse({ status: "done" }).success).toBe(false);
  });

  it("validates the Bandcamp row in each state, and the owner's decision (#1397)", () => {
    expect(albumBandcampSchema.parse(bandcamp)).toEqual(bandcamp);
    for (const state of ["not_checked", "matched", "possible", "none", "unavailable"]) {
      expect(albumBandcampSchema.safeParse({ ...bandcamp, state }).success).toBe(true);
    }
    expect(albumBandcampSchema.safeParse({ ...bandcamp, state: "maybe" }).success).toBe(false);
    expect(
      albumBandcampSchema.safeParse({
        ...bandcamp,
        vinyl: [{ ...bandcamp.vinyl[0], quantity: -1 }],
      }).success,
    ).toBe(false);
    expect(albumBandcampDecisionSchema.parse({ decision: "reject" })).toEqual({
      decision: "reject",
    });
    expect(albumBandcampDecisionSchema.safeParse({ decision: "maybe" }).success).toBe(false);
  });

  it("lists the two price sorts and publishes JSON schemas", () => {
    expect(ALBUM_MARKET_SORTS).toEqual(["lowest_price:asc", "num_for_sale:desc"]);
    expect(Object.keys(albumMarketJsonSchemas)).toEqual([
      "AlbumMarket",
      "AlbumMarketRefreshResponse",
      "AlbumBandcamp",
      "AlbumBandcampDecision",
    ]);
  });
});
