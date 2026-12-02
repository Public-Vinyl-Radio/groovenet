import { z } from "zod";

/**
 * Artist context from open sources (#1333): Wikipedia, Wikidata, MusicBrainz
 * and Wikimedia Commons. Opt-in per install, off by default.
 */
export const artistImageSourceSchema = z.enum(["discogs", "commons", "manual"]);
export const artistImageChoiceSchema = z.enum(["discogs", "commons", "manual", "none"]);

/** One stored image. Commons images always carry author, licence and file page. */
export const artistImageSchema = z.object({
  source: artistImageSourceSchema,
  url: z.string(),
  author: z.string().nullable(),
  license: z.string().nullable(),
  license_url: z.string().nullable(),
  file_page_url: z.string().nullable(),
});

/** The Wikipedia page summary, with what its CC BY-SA attribution needs. */
export const artistWikipediaSchema = z.object({
  lang: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  extract: z.string(),
  article_url: z.string(),
  revision_id: z.number().int(),
  license: z.string(),
  license_url: z.string(),
  hidden: z.boolean(),
  fetched_at: z.string().nullable(),
});

export const externalIdSourceSchema = z.enum(["wikipedia", "wikidata", "musicbrainz"]);
export const externalIdMatchMethodSchema = z.enum([
  "discogs_link",
  "wikidata",
  "musicbrainz_backlink",
  "musicbrainz_link",
  "name_search",
]);
/** How an ID was found, and whether it is trusted. A name search is never confident. */
export const artistExternalIdSchema = z.object({
  source: externalIdSourceSchema,
  external_id: z.string(),
  url: z.string().nullable(),
  match_method: externalIdMatchMethodSchema,
  confidence: z.number().min(0).max(1),
  confident: z.boolean(),
});

export const artistImageChoiceUpdateSchema = z
  .object({ choice: artistImageChoiceSchema.nullable() })
  .strict();
export const artistWikipediaUpdateSchema = z.object({ hidden: z.boolean() }).strict();

export const openDataSiteSchema = z.object({
  name: z.string(),
  host: z.string(),
  purpose: z.string(),
});
export const openDataSettingsSchema = z.object({
  enabled: z.boolean(),
  sites: z.array(openDataSiteSchema),
});
export const openDataSettingsUpdateSchema = z.object({ enabled: z.boolean() }).strict();

export const artistContextBackfillRequestSchema = z
  .object({
    friend_id: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(10000).optional(),
    /** One artist by slug, matched again even when fresh: an on-demand refresh. */
    artist: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export const artistContextBackfillRunSchema = z.object({
  run_id: z.string(),
  total: z.number().int().nonnegative(),
  processed: z.number().int().nonnegative(),
  matched: z.number().int().nonnegative(),
  unconfirmed: z.number().int().nonnegative(),
  no_match: z.number().int().nonnegative(),
  with_summary: z.number().int().nonnegative(),
  with_image: z.number().int().nonnegative(),
  images_skipped: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
  errors: z.array(z.string()),
  complete: z.boolean(),
});

export type ArtistImageSource = z.infer<typeof artistImageSourceSchema>;
export type ArtistImageChoice = z.infer<typeof artistImageChoiceSchema>;
export type ArtistImage = z.infer<typeof artistImageSchema>;
export type ArtistWikipedia = z.infer<typeof artistWikipediaSchema>;
export type ArtistExternalId = z.infer<typeof artistExternalIdSchema>;
export type ExternalIdMatchMethod = z.infer<typeof externalIdMatchMethodSchema>;
export type ArtistImageChoiceUpdate = z.infer<typeof artistImageChoiceUpdateSchema>;
export type ArtistWikipediaUpdate = z.infer<typeof artistWikipediaUpdateSchema>;
export type OpenDataSite = z.infer<typeof openDataSiteSchema>;
export type OpenDataSettings = z.infer<typeof openDataSettingsSchema>;
export type OpenDataSettingsUpdate = z.infer<typeof openDataSettingsUpdateSchema>;
export type ArtistContextBackfillRequest = z.infer<typeof artistContextBackfillRequestSchema>;
export type ArtistContextBackfillRun = z.infer<typeof artistContextBackfillRunSchema>;

export const openDataJsonSchemas = {
  ArtistImage: z.toJSONSchema(artistImageSchema),
  ArtistWikipedia: z.toJSONSchema(artistWikipediaSchema),
  ArtistExternalId: z.toJSONSchema(artistExternalIdSchema),
  ArtistImageChoiceUpdate: z.toJSONSchema(artistImageChoiceUpdateSchema),
  ArtistWikipediaUpdate: z.toJSONSchema(artistWikipediaUpdateSchema),
  OpenDataSettings: z.toJSONSchema(openDataSettingsSchema),
  OpenDataSettingsUpdate: z.toJSONSchema(openDataSettingsUpdateSchema),
  ArtistContextBackfillRequest: z.toJSONSchema(artistContextBackfillRequestSchema),
  ArtistContextBackfillRun: z.toJSONSchema(artistContextBackfillRunSchema),
};
