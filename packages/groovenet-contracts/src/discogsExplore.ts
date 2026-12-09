import { z } from "zod";
import { albumOwnershipSchema } from "./ownership.js";

// Discogs exploration data (#1418, epic #584): an artist's discography, a
// label's catalogue, a master search and a master's detail, from Discogs and
// cached, every result marked against one library's albums. This is the
// grounded source for exploring outside the library; nothing here is a pick.

/** `albums` keeps studio and live albums; `all` also keeps compilations, singles, EPs and promos. */
export const DISCOGS_EXPLORE_FORMATS = ["albums", "all"] as const;
export const discogsExploreFormatsSchema = z.enum(DISCOGS_EXPLORE_FORMATS);

const booleanParam = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

/** Shared query parameters. `include_owned=false` hides what the library already owns. */
export const discogsExploreQuerySchema = z.object({
  include_owned: booleanParam.optional(),
  formats: discogsExploreFormatsSchema.optional(),
  refresh: booleanParam.optional(),
  /** Pages of 100 to fetch at most (default 5, at most 20). */
  max_pages: z.coerce.number().int().min(1).max(20).optional(),
});

export const DISCOGS_SEARCH_SORTS = ["relevance", "want", "have", "year", "title"] as const;

/** `GET /api/discogs/search`: style or genre is required; the year range and sort run on the cached rows. */
export const discogsSearchQuerySchema = discogsExploreQuerySchema
  .extend({
    style: z.string().trim().min(1).max(100).optional(),
    genre: z.string().trim().min(1).max(100).optional(),
    year_from: z.coerce.number().int().min(1800).max(2100).optional(),
    year_to: z.coerce.number().int().min(1800).max(2100).optional(),
    country: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(DISCOGS_SEARCH_SORTS).optional(),
  })
  .refine((q) => q.style || q.genre, { message: "style or genre is required" })
  .refine((q) => q.year_from == null || q.year_to == null || q.year_from <= q.year_to, {
    message: "year_from must not be after year_to",
  });

export const discogsMasterQuerySchema = discogsExploreQuerySchema
  .pick({ refresh: true })
  .extend({ include_versions: booleanParam.optional() });

/** An artist or label path parameter: a Discogs id, or a library slug. */
export const discogsExploreRefParamsSchema = z.object({ id: z.string().trim().min(1).max(200) });
export const discogsMasterParamsSchema = z.object({ id: z.string().regex(/^\d+$/) });

/**
 * Where a result stands in the library: matched by Discogs master first, then
 * by release. `release_id`/`friend_id` name the album that matched. Null
 * status: not in the library.
 */
export const discogsLibraryStatusSchema = z.object({
  status: albumOwnershipSchema.nullable(),
  release_id: z.string().nullable(),
  friend_id: z.number().int().nullable(),
});

/** Discogs community counts: users who have it and who want it. Null when Discogs gave none. */
export const discogsCommunitySchema = z.object({
  have: z.number().int().nonnegative().nullable(),
  want: z.number().int().nonnegative().nullable(),
});

/** Albums one library has by an artist, per ownership. */
export const discogsArtistLibraryCountsSchema = z.object({
  owned: z.number().int().nonnegative(),
  wanted: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
});

/** Where the rows came from and how complete they are. */
export const discogsExploreSourceSchema = z.object({
  /** When Discogs was last asked. */
  fetched_at: z.string(),
  /** True when this answer came from the cache without asking Discogs. */
  cached: z.boolean(),
  pages_fetched: z.number().int().nonnegative(),
  /** Rows Discogs reports in total, when it says. */
  total_items: z.number().int().nonnegative().nullable(),
  /** More pages exist than the page cap fetched. */
  truncated: z.boolean(),
});

/** Rows left out of `items`, and why. */
export const discogsExploreHiddenSchema = z.object({
  formats: z.number().int().nonnegative(),
  owned: z.number().int().nonnegative(),
});

const thumb = z.string().nullable();
const year = z.number().int().nullable();

const exploredItemFields = {
  library: discogsLibraryStatusSchema,
  /** Set (true) only once the exploration log (#1437) says this was dismissed. */
  dismissed: z.boolean().optional(),
};

export const discogsDiscographyItemSchema = z.object({
  kind: z.enum(["master", "release"]),
  /** The master id for a master, else the release id. */
  id: z.number().int(),
  master_id: z.number().int().nullable(),
  release_id: z.number().int().nullable(),
  title: z.string(),
  artist: z.string(),
  year,
  /** Discogs format text; artist listings give masters none. */
  format: z.string().nullable(),
  label: z.string().nullable(),
  thumb,
  community: discogsCommunitySchema,
  ...exploredItemFields,
});

export const discogsArtistSchema = z.object({
  id: z.number().int(),
  name: z.string().nullable(),
  /** The profile's links (Bandcamp, a homepage…), as Discogs lists them. */
  urls: z.array(z.string()),
  library: discogsArtistLibraryCountsSchema,
});

export const discogsDiscographyResponseSchema = z.object({
  artist: discogsArtistSchema,
  formats: discogsExploreFormatsSchema,
  items: z.array(discogsDiscographyItemSchema),
  hidden: discogsExploreHiddenSchema,
  source: discogsExploreSourceSchema,
});

export const discogsLabelReleaseSchema = z.object({
  release_id: z.number().int(),
  title: z.string(),
  year,
  format: z.string().nullable(),
  catno: z.string().nullable(),
});

/** One master of a label's catalogue (its releases on the label), or a release with no known master. */
export const discogsLabelItemSchema = z.object({
  kind: z.enum(["master", "release"]),
  /** The master id for a master, else the release id. */
  id: z.number().int(),
  master_id: z.number().int().nullable(),
  title: z.string(),
  artist: z.string(),
  /** The earliest year among its releases on the label. */
  year,
  format: z.string().nullable(),
  catno: z.string().nullable(),
  thumb,
  /** Summed over its releases on the label; null when none had counts. */
  community: discogsCommunitySchema,
  releases: z.array(discogsLabelReleaseSchema),
  ...exploredItemFields,
});

export const discogsLabelResponseSchema = z.object({
  label: z.object({ id: z.number().int(), name: z.string().nullable() }),
  formats: discogsExploreFormatsSchema,
  items: z.array(discogsLabelItemSchema),
  hidden: discogsExploreHiddenSchema,
  source: discogsExploreSourceSchema,
});

export const discogsSearchItemSchema = z.object({
  master_id: z.number().int(),
  title: z.string(),
  artist: z.string(),
  year,
  styles: z.array(z.string()),
  genres: z.array(z.string()),
  country: z.string().nullable(),
  format: z.string().nullable(),
  label: z.string().nullable(),
  thumb,
  community: discogsCommunitySchema,
  ...exploredItemFields,
});

export const discogsSearchResponseSchema = z.object({
  query: z.object({
    style: z.string().nullable(),
    genre: z.string().nullable(),
    year_from: year,
    year_to: year,
    country: z.string().nullable(),
    sort: z.enum(DISCOGS_SEARCH_SORTS),
  }),
  formats: discogsExploreFormatsSchema,
  items: z.array(discogsSearchItemSchema),
  hidden: discogsExploreHiddenSchema.extend({
    /** Outside year_from..year_to (Discogs takes one year, so a range is filtered here). */
    years: z.number().int().nonnegative(),
  }),
  source: discogsExploreSourceSchema,
});

export const discogsMasterVersionSchema = z.object({
  release_id: z.number().int(),
  title: z.string().nullable(),
  format: z.string().nullable(),
  label: z.string().nullable(),
  country: z.string().nullable(),
  released: z.string().nullable(),
  library: discogsLibraryStatusSchema,
});

export const discogsMasterResponseSchema = z.object({
  master_id: z.number().int(),
  title: z.string(),
  artist: z.string(),
  artists: z.array(
    z.object({
      id: z.number().int().nullable(),
      name: z.string(),
      library: discogsArtistLibraryCountsSchema.nullable(),
    }),
  ),
  year,
  styles: z.array(z.string()),
  genres: z.array(z.string()),
  tracklist: z.array(
    z.object({
      position: z.string(),
      title: z.string(),
      duration: z.string().nullable(),
      type: z.string(),
    }),
  ),
  main_release_id: z.number().int().nullable(),
  thumb,
  num_for_sale: z.number().int().nullable(),
  lowest_price: z.number().nullable(),
  /** From the last search or discography that listed this master; masters themselves carry none. */
  community: discogsCommunitySchema.extend({ seen_at: z.string().nullable() }),
  library: discogsLibraryStatusSchema,
  dismissed: z.boolean().optional(),
  /** Vinyl pressings, newest first (up to 100), when `include_versions` was asked. */
  versions: z.array(discogsMasterVersionSchema).nullable(),
  source: z.object({ fetched_at: z.string(), cached: z.boolean() }),
});

export type DiscogsExploreFormats = z.infer<typeof discogsExploreFormatsSchema>;
export type DiscogsSearchSort = (typeof DISCOGS_SEARCH_SORTS)[number];
export type DiscogsLibraryStatus = z.infer<typeof discogsLibraryStatusSchema>;
export type DiscogsCommunity = z.infer<typeof discogsCommunitySchema>;
export type DiscogsArtistLibraryCounts = z.infer<typeof discogsArtistLibraryCountsSchema>;
export type DiscogsExploreSource = z.infer<typeof discogsExploreSourceSchema>;
export type DiscogsDiscographyItem = z.infer<typeof discogsDiscographyItemSchema>;
export type DiscogsDiscographyResponse = z.infer<typeof discogsDiscographyResponseSchema>;
export type DiscogsLabelItem = z.infer<typeof discogsLabelItemSchema>;
export type DiscogsLabelResponse = z.infer<typeof discogsLabelResponseSchema>;
export type DiscogsSearchItem = z.infer<typeof discogsSearchItemSchema>;
export type DiscogsSearchResponse = z.infer<typeof discogsSearchResponseSchema>;
export type DiscogsMasterVersionItem = z.infer<typeof discogsMasterVersionSchema>;
export type DiscogsMasterResponse = z.infer<typeof discogsMasterResponseSchema>;
export type DiscogsSearchQuery = z.input<typeof discogsSearchQuerySchema>;

export const discogsExploreJsonSchemas = {
  DiscogsDiscographyResponse: z.toJSONSchema(discogsDiscographyResponseSchema),
  DiscogsLabelResponse: z.toJSONSchema(discogsLabelResponseSchema),
  DiscogsSearchResponse: z.toJSONSchema(discogsSearchResponseSchema),
  DiscogsMasterResponse: z.toJSONSchema(discogsMasterResponseSchema),
};
