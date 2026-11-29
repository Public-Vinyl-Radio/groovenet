import { z } from "zod";
import { albumNoteSegmentSchema } from "./albumAbout.js";

const source = z.enum(["discogs", "manual"]).nullable();
export const artistAboutSchema = z.object({
  bio: z.string().nullable(),
  bio_segments: z.array(albumNoteSegmentSchema),
  bio_source: source,
  image_url: z.string().nullable(),
  image_source: source,
  discogs_url: z.string().nullable(),
  fetched_at: z.string().nullable(),
});
export const artistBioUpdateSchema = z.object({ bio: z.string().trim().max(20000) }).strict();
export const artistAboutBackfillRequestSchema = z
  .object({
    friend_id: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(10000).optional(),
  })
  .strict();
export const artistAboutBackfillRunSchema = z.object({
  run_id: z.string(),
  total: z.number().int().nonnegative(),
  fetched: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  with_bio: z.number().int().nonnegative(),
  with_image: z.number().int().nonnegative(),
  errors: z.array(z.string()),
  complete: z.boolean(),
});
export type ArtistAbout = z.infer<typeof artistAboutSchema>;
export type ArtistBioUpdate = z.infer<typeof artistBioUpdateSchema>;
export type ArtistAboutBackfillRequest = z.infer<typeof artistAboutBackfillRequestSchema>;
export type ArtistAboutBackfillRun = z.infer<typeof artistAboutBackfillRunSchema>;
export const artistAboutJsonSchemas = {
  ArtistAbout: z.toJSONSchema(artistAboutSchema),
  ArtistBioUpdate: z.toJSONSchema(artistBioUpdateSchema),
  ArtistAboutBackfillRequest: z.toJSONSchema(artistAboutBackfillRequestSchema),
  ArtistAboutBackfillRun: z.toJSONSchema(artistAboutBackfillRunSchema),
};
