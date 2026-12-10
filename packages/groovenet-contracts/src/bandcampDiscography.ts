import { z } from "zod";
import { albumOwnershipSchema } from "./ownership.js";
import { explorationTopicSchema } from "./explorations.js";

// An artist's Bandcamp discography (#1430, epic #584): the releases on the
// artist's Bandcamp `/music` page, each matched against the library and against
// the cached Discogs discography. The artist's Bandcamp URL comes only from
// their Discogs profile links; nothing here is ever searched for or guessed.

const booleanParam = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

/** `GET /api/artists/{slug}/bandcamp` query. `refresh` asks Bandcamp again instead of the cache. */
export const bandcampDiscographyQuerySchema = z.object({
  refresh: booleanParam.optional(),
  /** The dig this lookup belongs to, for the exploration log. */
  topic: explorationTopicSchema.optional(),
});

/** A release as read from the Bandcamp page. */
export const bandcampReleaseSchema = z.object({
  title: z.string(),
  url: z.string(),
  kind: z.enum(["album", "track"]),
  cover_url: z.string().nullable(),
  /** Only when the page shows one. */
  year: z.number().int().nullable(),
  /** Set on a label page, where releases are by different artists. */
  artist: z.string().nullable(),
});

/** Where a release stands in the library, matched by normalised title. */
export const bandcampLibraryMatchSchema = z.object({
  status: albumOwnershipSchema.nullable(),
  release_id: z.string().nullable(),
});

/** The Discogs master or release a Bandcamp release matched in the cached discography. */
export const bandcampDiscogsMatchSchema = z.object({
  kind: z.enum(["master", "release"]),
  id: z.number().int(),
  master_id: z.number().int().nullable(),
  title: z.string(),
  year: z.number().int().nullable(),
});

export const bandcampDiscographyReleaseSchema = bandcampReleaseSchema.extend({
  library: bandcampLibraryMatchSchema,
  discogs: bandcampDiscogsMatchSchema.nullable(),
  /**
   * True when the cached Discogs discography has no match: Bandcamp-only. Null
   * when no Discogs discography is cached, so nothing can be said.
   */
  bandcamp_only: z.boolean().nullable(),
});

/**
 * `ok`: the list is here (possibly from the cache). `no_link`: the artist has
 * no Bandcamp link on Discogs, so nothing was looked up. `disabled`: the
 * library's Bandcamp lookup is off. `unavailable`: Bandcamp could not be read
 * and nothing was cached.
 */
export const BANDCAMP_DISCOGRAPHY_STATES = ["ok", "no_link", "disabled", "unavailable"] as const;

export const bandcampDiscographyResponseSchema = z.object({
  state: z.enum(BANDCAMP_DISCOGRAPHY_STATES),
  /** A sentence saying what happened when `state` is not `ok`, or when the list is stale. */
  message: z.string().nullable(),
  artist: z.object({
    slug: z.string().nullable(),
    discogs_id: z.number().int().nullable(),
    name: z.string().nullable(),
  }),
  /** The artist's Bandcamp page, from their Discogs links; null with no link. */
  bandcamp_url: z.string().nullable(),
  releases: z.array(bandcampDiscographyReleaseSchema),
  /** True when a Discogs discography was cached to match against. */
  discogs_checked: z.boolean(),
  /** When Bandcamp was last read successfully. */
  checked_at: z.string().nullable(),
  /** True when this answer came from the cache without asking Bandcamp. */
  cached: z.boolean(),
  /** True when the last refresh failed and the list is the last good one. */
  stale: z.boolean(),
});

export type BandcampDiscographyQuery = z.input<typeof bandcampDiscographyQuerySchema>;
export type BandcampRelease = z.infer<typeof bandcampReleaseSchema>;
export type BandcampDiscographyRelease = z.infer<typeof bandcampDiscographyReleaseSchema>;
export type BandcampDiscographyState = (typeof BANDCAMP_DISCOGRAPHY_STATES)[number];
export type BandcampDiscographyResponse = z.infer<typeof bandcampDiscographyResponseSchema>;

export const bandcampDiscographyJsonSchemas = {
  BandcampDiscographyResponse: z.toJSONSchema(bandcampDiscographyResponseSchema),
};
