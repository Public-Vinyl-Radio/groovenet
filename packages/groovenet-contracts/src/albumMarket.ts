import { z } from "zod";

// Where to buy a wanted album (#1396, epic #1383): Discogs marketplace stats
// and price suggestions for the wanted pressing and the vinyl pressings that
// share its master. Prices are "from": the lowest listing ignores condition
// and shipping. Wanted albums only, and only in a library that switched
// `track_market` on.

export const albumMarketQuerySchema = z.object({
  friend_id: z.coerce.number().int().positive(),
});

/** Discogs sorts we add to `GET /api/albums` (`sort=`), wanted albums only; albums with no data last. */
export const ALBUM_MARKET_SORTS = ["lowest_price:asc", "num_for_sale:desc"] as const;

/** One pressing's market line: this record, or the cheapest other pressing. */
export const albumMarketPressingSchema = z.object({
  release_id: z.string(),
  year: z.number().int().nullable(),
  label: z.string().nullable(),
  country: z.string().nullable(),
  format: z.string().nullable(),
  num_for_sale: z.number().int().nonnegative(),
  /** Null when nothing is for sale. */
  lowest_price: z.number().nullable(),
  currency: z.string().nullable(),
  /** The Discogs sell page for this release (listings aren't in the API). */
  sell_url: z.string(),
});

/** What list rows and cards show as badges: "N for sale from $X", "Repress available", "Deal". */
export const albumMarketSummarySchema = z.object({
  num_for_sale: z.number().int().nonnegative(),
  lowest_price: z.number().nullable(),
  currency: z.string().nullable(),
  repress_available: z.boolean(),
  deal: z.boolean(),
  checked_at: z.string(),
});

export const albumMarketSchema = z.object({
  release_id: z.string(),
  friend_id: z.number().int(),
  /** The library's `track_market` setting. When off, nothing else is filled in. */
  enabled: z.boolean(),
  /** The album is on the wantlist; the panel is for wanted albums only. */
  wanted: z.boolean(),
  /** A refresh is running now. */
  refreshing: z.boolean(),
  /** When the last refresh finished; null before the first. */
  checked_at: z.string().nullable(),
  this_pressing: albumMarketPressingSchema.nullable(),
  /** The suggested price for a Very Good Plus copy of this pressing; null when Discogs gave none. */
  suggested_vg_plus: z.number().nullable(),
  suggested_currency: z.string().nullable(),
  cheapest_other: albumMarketPressingSchema.nullable(),
  /** Much cheaper than this pressing (or this has none for sale): the panel leads with it. */
  cheapest_other_first: z.boolean(),
  repress_available: z.boolean(),
  deal: z.boolean(),
  /** Vinyl pressings looked at, this one included. */
  pressings_checked: z.number().int().nonnegative(),
  master_sell_url: z.string().nullable(),
});

export const albumMarketRefreshResponseSchema = z.object({
  status: z.enum(["queued", "already_running"]),
});

export type AlbumMarketPressing = z.infer<typeof albumMarketPressingSchema>;
export type AlbumMarketSummary = z.infer<typeof albumMarketSummarySchema>;
export type AlbumMarket = z.infer<typeof albumMarketSchema>;
export type AlbumMarketRefreshResponse = z.infer<typeof albumMarketRefreshResponseSchema>;

export const albumMarketJsonSchemas = {
  AlbumMarket: z.toJSONSchema(albumMarketSchema),
  AlbumMarketRefreshResponse: z.toJSONSchema(albumMarketRefreshResponseSchema),
};
