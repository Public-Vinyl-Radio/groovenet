import { z } from "zod";

// "About this record" (#1331): facts parsed from the saved Discogs release.
// Public release data: the same for every library that holds the release, and
// nothing the owner wrote (their own notes stay on the album as `album_notes`).

export const albumRoleClassSchema = z.enum(["instrument", "vocal", "production", "other"]);

/** One role a person holds on the record, with the tracks it covers. */
export const albumCreditRoleSchema = z.object({
  /** Spelling-normalised: "Guitar", "Written By". */
  role: z.string(),
  /** The bracketed detail Discogs gives, joined: "Acoustic", "Backing". */
  detail: z.string().nullable(),
  /** Track positions or ranges ("A1", "A1 to A3"); null when the role covers the whole record. */
  tracks: z.array(z.string()).nullable(),
});

export const albumCreditPersonSchema = z.object({
  name: z.string(),
  /** How the release credits them, when it differs from `name`. */
  credited_as: z.string(),
  discogs_artist_id: z.number().int().nullable(),
  /** Set only when the Discogs artist is one of the library's reconciled artists. */
  artist: z.object({ slug: z.string(), name: z.string() }).nullable(),
  roles: z.array(albumCreditRoleSchema),
});

export const albumCreditGroupSchema = z.object({
  class: albumRoleClassSchema,
  people: z.array(albumCreditPersonSchema),
});

export const albumPressingSchema = z.object({
  release_year: z.number().int().nullable(),
  /** The master release's year, when it is earlier than this pressing. */
  original_year: z.number().int().nullable(),
  /** null: not known yet (the master's year has not been fetched and the format is silent). */
  is_reissue: z.boolean().nullable(),
  /** Which signal decided: the master's year (wins when known) or the format descriptions. */
  signal: z.enum(["master_year", "format"]).nullable(),
  master_id: z.number().int().nullable(),
  master_year: z.number().int().nullable(),
  /** Format descriptions naming a reissue, repress or remaster. */
  reissue_format: z.array(z.string()),
});

export const albumCompanyGroupSchema = z.object({
  /** Discogs' entity type: "Recorded At", "Pressed By", "Distributed By". */
  type: z.string(),
  /** "studio": where it was recorded, mastered and pressed; "business": the rest. Legal notices are left out. */
  group: z.enum(["studio", "business"]),
  companies: z.array(
    z.object({
      name: z.string(),
      discogs_id: z.number().int().nullable(),
      catno: z.string().nullable(),
    }),
  ),
});

export const albumNoteSegmentSchema = z.object({
  kind: z.enum(["text", "artist", "label", "release", "master", "url"]),
  text: z.string(),
  /** An app path (`internal`) or an http(s) URL; null for plain text. */
  href: z.string().nullable(),
  internal: z.boolean(),
});

export const albumAboutSchema = z.object({
  release_id: z.string(),
  friend_id: z.number().int(),
  /** False until the release file has been parsed (an import or `albums about-backfill`). */
  parsed: z.boolean(),
  pressing: albumPressingSchema.nullable(),
  /** Grouped by role class in the order instrument, vocal, production, other; empty classes left out. */
  credits: z.array(albumCreditGroupSchema),
  companies: z.array(albumCompanyGroupSchema),
  notes: z
    .object({
      /** Plain text with the markup resolved. */
      text: z.string(),
      segments: z.array(albumNoteSegmentSchema),
    })
    .nullable(),
});

export const albumAboutQuerySchema = z.object({
  friend_id: z.coerce.number().int().positive(),
});

export const albumAboutBackfillRequestSchema = z.object({
  friend_id: z.number().int().positive().optional(),
  /** Rewrite albums whose parsed facts are unchanged. */
  force: z.boolean().optional(),
  /**
   * Fetch missing master years from Discogs after parsing (default true). The
   * only network step: about one request a second, and only with a Discogs token.
   */
  masters: z.boolean().optional(),
  /** Fetch at most this many masters; the rest are left for the next run. */
  master_limit: z.number().int().positive().optional(),
});

/**
 * Progress and report for one "About this record" backfill (#1331). Every album
 * in scope lands in one of `parsed`, `unchanged`, `missing_files` or `failed`;
 * then each master without a stored year lands in one of `fetched`,
 * `not_found` or `failed`. `complete` is true once both phases are done.
 * Last, every album in scope has its original year recomputed (#1338).
 */
export const albumAboutBackfillRunSchema = z.object({
  run_id: z.string(),
  phase: z.enum(["facts", "masters", "done"]),
  total: z.number().int(),
  parsed: z.number().int(),
  unchanged: z.number().int(),
  missing_files: z.number().int(),
  failed: z.number().int(),
  /** Of the albums read this run (parsed or unchanged). */
  with_credits: z.number().int(),
  with_companies: z.number().int(),
  with_notes: z.number().int(),
  reissue_format: z.number().int(),
  masters: z.object({
    total: z.number().int(),
    fetched: z.number().int(),
    not_found: z.number().int(),
    failed: z.number().int(),
    /** Why the master step did not run: no Discogs token, or `masters: false`. */
    skipped: z.enum(["no_token", "disabled"]).nullable(),
  }),
  /**
   * Albums whose original year changed when the run recomputed them all (#1338),
   * from the stored master years. Absent from servers before #1338.
   */
  original_years_updated: z.number().int().optional(),
  errors: z.array(z.string()),
  started_at: z.number().int().meta({ description: "Epoch milliseconds" }),
  updated_at: z.number().int().meta({ description: "Epoch milliseconds" }),
  complete: z.boolean(),
});

export type AlbumRoleClass = z.infer<typeof albumRoleClassSchema>;
export type AlbumCreditRole = z.infer<typeof albumCreditRoleSchema>;
export type AlbumCreditPerson = z.infer<typeof albumCreditPersonSchema>;
export type AlbumCreditGroup = z.infer<typeof albumCreditGroupSchema>;
export type AlbumPressing = z.infer<typeof albumPressingSchema>;
export type AlbumCompanyGroup = z.infer<typeof albumCompanyGroupSchema>;
export type AlbumNoteSegment = z.infer<typeof albumNoteSegmentSchema>;
export type AlbumAbout = z.infer<typeof albumAboutSchema>;
export type AlbumAboutBackfillRequest = z.infer<typeof albumAboutBackfillRequestSchema>;
export type AlbumAboutBackfillRun = z.infer<typeof albumAboutBackfillRunSchema>;

export const albumAboutJsonSchemas = {
  AlbumAbout: z.toJSONSchema(albumAboutSchema),
  AlbumAboutBackfillRequest: z.toJSONSchema(albumAboutBackfillRequestSchema, { io: "input" }),
  AlbumAboutBackfillRun: z.toJSONSchema(albumAboutBackfillRunSchema),
};
