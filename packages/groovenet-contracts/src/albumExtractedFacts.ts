import { z } from "zod";

/**
 * Album facts extracted by a local model (#1334): scene, region, vocals,
 * instrumentation and notable facts, pulled out of the text already gathered
 * for an album (Discogs release notes, the album's and its artists' Wikipedia
 * summaries). Every value cites its source and a passage that is checked to
 * occur in that source. Opt-in per install, off by default, and only ever sent
 * to a local Ollama.
 */
export const extractedFactFieldSchema = z.enum([
  "scene",
  "region",
  "vocals",
  "instrumentation",
  "notable",
]);
/** Where a passage came from. `wikipedia_artist` names the artist in `source_name`. */
export const extractedFactSourceSchema = z.enum([
  "discogs_notes",
  "wikipedia_album",
  "wikipedia_artist",
]);
/** `edited` and `hidden` are the owner's and survive re-extraction. */
export const extractedFactStatusSchema = z.enum(["extracted", "edited", "hidden"]);

export const extractedFactSchema = z.object({
  id: z.number().int().positive(),
  field: extractedFactFieldSchema,
  /** What the page shows: the owner's edit, else what the model extracted. */
  value: z.string(),
  extracted_value: z.string(),
  source: extractedFactSourceSchema,
  /** The artist's name for `wikipedia_artist`; null otherwise. */
  source_name: z.string().nullable(),
  /** Article URL for Wikipedia sources; null for the Discogs notes. */
  source_url: z.string().nullable(),
  /** Verbatim from the source text. */
  passage: z.string(),
  status: extractedFactStatusSchema,
});

export const factExtractionStatusSchema = z.enum(["extracted", "no_input", "failed"]);
/** How a result was made, recorded with it (model, digest, prompt hash, options). */
export const factExtractionSchema = z.object({
  status: factExtractionStatusSchema,
  model: z.string().nullable(),
  model_digest: z.string().nullable(),
  prompt_hash: z.string().nullable(),
  options: z.record(z.string(), z.unknown()).nullable(),
  input_hash: z.string(),
  /** Facts the model returned that failed a check (no passage found, restated metadata, …). */
  dropped: z.number().int().nonnegative(),
  duration_ms: z.number().int().nonnegative().nullable(),
  error: z.string().nullable(),
  extracted_at: z.string(),
});

export const albumExtractedFactsSchema = z.object({
  release_id: z.string(),
  friend_id: z.number().int(),
  /** Whether new extractions can run: the setting is on and a usable OLLAMA_URL is set. */
  extraction_available: z.boolean(),
  /** Null when the album was never extracted or has no Discogs release to key on. */
  extraction: factExtractionSchema.nullable(),
  /** Hidden facts are listed for the owner and the CLI; the page shows them only to the owner. */
  facts: z.array(extractedFactSchema),
});
export const albumExtractedFactsQuerySchema = z.object({
  friend_id: z.coerce.number().int().positive(),
});
/** `value: null` resets an edit to what was extracted. */
export const extractedFactUpdateSchema = z
  .object({
    value: z.string().trim().min(1).max(300).nullable().optional(),
    hidden: z.boolean().optional(),
  })
  .strict()
  .refine((u) => u.value !== undefined || u.hidden !== undefined, {
    message: "Pass value or hidden",
  });

export const localModelSettingsSchema = z.object({
  enabled: z.boolean(),
  /** The Ollama model that would run (OLLAMA_MODEL, else the default). */
  model: z.string(),
  /** OLLAMA_URL is set and allowed: loopback or a private-network address. */
  configured: z.boolean(),
  /** Why extraction cannot run, or null when it can. */
  unavailable_reason: z.string().nullable(),
});
export const localModelSettingsUpdateSchema = z.object({ enabled: z.boolean() }).strict();

const backfillScope = {
  friend_id: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(10000).optional(),
  /** One album by release ID (needs `friend_id`). */
  release_id: z.string().trim().min(1).max(64).optional(),
  /** Extract again even when the inputs are unchanged. */
  force: z.boolean().optional(),
};
const needsFriend = <T extends { release_id?: string; friend_id?: number }>(r: T) =>
  r.release_id === undefined || r.friend_id !== undefined;
export const albumFactsBackfillRequestSchema = z
  .object(backfillScope)
  .strict()
  .refine(needsFriend, { message: "release_id needs friend_id", path: ["friend_id"] });
export const albumFactsBackfillEstimateQuerySchema = z
  .object({
    friend_id: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(10000).optional(),
    release_id: z.string().trim().min(1).max(64).optional(),
    force: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
  })
  .refine(needsFriend, { message: "release_id needs friend_id", path: ["friend_id"] });
export const albumFactsBackfillEstimateSchema = z.object({
  /** Albums with text whose inputs changed (or were never extracted), up to `limit`. */
  pending: z.number().int().nonnegative(),
  model: z.string(),
  /** Median model time per album over recent extractions with this model; null before any. */
  ms_per_album: z.number().int().nonnegative().nullable(),
  /** How many recorded extractions the median is over. */
  measured_albums: z.number().int().nonnegative(),
  estimated_seconds: z.number().int().nonnegative().nullable(),
});
export const albumFactsBackfillRunSchema = z.object({
  run_id: z.string(),
  model: z.string(),
  total: z.number().int().nonnegative(),
  processed: z.number().int().nonnegative(),
  /** Inputs unchanged since the last extraction with this model and prompt: no model call. */
  unchanged: z.number().int().nonnegative(),
  extracted: z.number().int().nonnegative(),
  no_input: z.number().int().nonnegative(),
  facts: z.number().int().nonnegative(),
  dropped: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** Mean model time per album in this run so far. */
  ms_per_album: z.number().int().nonnegative().nullable(),
  errors: z.array(z.string()),
  complete: z.boolean(),
});

export type ExtractedFactField = z.infer<typeof extractedFactFieldSchema>;
export type ExtractedFactSource = z.infer<typeof extractedFactSourceSchema>;
export type ExtractedFactStatus = z.infer<typeof extractedFactStatusSchema>;
export type ExtractedFact = z.infer<typeof extractedFactSchema>;
export type FactExtractionStatus = z.infer<typeof factExtractionStatusSchema>;
export type FactExtraction = z.infer<typeof factExtractionSchema>;
export type AlbumExtractedFacts = z.infer<typeof albumExtractedFactsSchema>;
export type ExtractedFactUpdate = z.infer<typeof extractedFactUpdateSchema>;
export type LocalModelSettings = z.infer<typeof localModelSettingsSchema>;
export type LocalModelSettingsUpdate = z.infer<typeof localModelSettingsUpdateSchema>;
export type AlbumFactsBackfillRequest = z.infer<typeof albumFactsBackfillRequestSchema>;
export type AlbumFactsBackfillEstimate = z.infer<typeof albumFactsBackfillEstimateSchema>;
export type AlbumFactsBackfillRun = z.infer<typeof albumFactsBackfillRunSchema>;

export const albumExtractedFactsJsonSchemas = {
  ExtractedFact: z.toJSONSchema(extractedFactSchema),
  FactExtraction: z.toJSONSchema(factExtractionSchema),
  AlbumExtractedFacts: z.toJSONSchema(albumExtractedFactsSchema),
  ExtractedFactUpdate: z.toJSONSchema(extractedFactUpdateSchema),
  LocalModelSettings: z.toJSONSchema(localModelSettingsSchema),
  LocalModelSettingsUpdate: z.toJSONSchema(localModelSettingsUpdateSchema),
  AlbumFactsBackfillRequest: z.toJSONSchema(albumFactsBackfillRequestSchema),
  AlbumFactsBackfillEstimate: z.toJSONSchema(albumFactsBackfillEstimateSchema),
  AlbumFactsBackfillRun: z.toJSONSchema(albumFactsBackfillRunSchema),
};
