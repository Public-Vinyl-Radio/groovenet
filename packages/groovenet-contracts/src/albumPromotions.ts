import { z } from "zod";

// Promote a wanted album when another pressing is bought (#1387, epic #1383).
// An import finds an owned release with the same Discogs master as a wanted
// album and records a pending promotion; nothing moves until the owner
// promotes it (the wanted album's audio, ratings, plays, notes and playlist
// entries move to the owned one, track by track) or keeps both.

export const ALBUM_PROMOTION_STATUSES = ["pending", "promoted", "kept"] as const;
export const albumPromotionStatusSchema = z.enum(ALBUM_PROMOTION_STATUSES);

export const albumPromotionListQuerySchema = z.object({
  friend_id: z.coerce.number().int().positive().optional(),
  /** Promotions where this release is the wanted or the owned album. */
  release_id: z.string().min(1).optional(),
  status: albumPromotionStatusSchema.default("pending"),
});

export const albumPromotionIdParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

/** One side of a promotion, as the notice and the preview show it. */
export const albumPromotionAlbumSchema = z.object({
  release_id: z.string(),
  title: z.string(),
  artist: z.string(),
  year: z.string().nullable(),
  label: z.string().nullable(),
  country: z.string().nullable(),
  format: z.string().nullable(),
  cover_url: z.string().nullable(),
  /** Null once a promotion removed the wanted album. */
  ownership: z.enum(["owned", "wanted", "passed"]).nullable(),
});

export const albumPromotionSchema = z.object({
  id: z.number().int(),
  friend_id: z.number().int(),
  master_id: z.number().int(),
  status: albumPromotionStatusSchema,
  created_at: z.string(),
  decided_at: z.string().nullable(),
  wanted: albumPromotionAlbumSchema,
  owned: albumPromotionAlbumSchema,
});

export const albumPromotionTrackSchema = z.object({
  track_id: z.string(),
  position: z.string().nullable(),
  title: z.string(),
  has_audio: z.boolean(),
});

export const ALBUM_PROMOTION_PAIR_METHODS = [
  "manual",
  "position",
  "title",
  "position_only",
] as const;

export const albumPromotionPairSchema = z.object({
  from: albumPromotionTrackSchema,
  to: albumPromotionTrackSchema,
  /** `position_only`: the positions match but the titles don't; worth a look. */
  method: z.enum(ALBUM_PROMOTION_PAIR_METHODS),
  /**
   * `moves`: the wanted track's audio goes to the owned one. `stays`: both have
   * audio, so the wanted track keeps its own. `none`: the wanted track has none.
   */
  audio: z.enum(["moves", "stays", "none"]),
});

export const albumPromotionMappingSchema = z.object({
  pairs: z.array(albumPromotionPairSchema),
  /** Their data stays on the wanted album. */
  unmatched_wanted: z.array(albumPromotionTrackSchema),
  /** Tracks only the owned pressing has: nothing moves to them. */
  unmatched_owned: z.array(albumPromotionTrackSchema),
});

export const albumPromotionDetailSchema = z.object({
  promotion: albumPromotionSchema,
  /** The default mapping; null once the promotion is decided. */
  mapping: albumPromotionMappingSchema.nullable(),
  wanted_tracks: z.array(albumPromotionTrackSchema),
  owned_tracks: z.array(albumPromotionTrackSchema),
});

export const albumPromotionListResponseSchema = z.object({
  promotions: z.array(albumPromotionSchema),
});

/** An owner fix: map `from` (wanted) to `to` (owned), or `to: null` to leave `from` alone. */
export const albumPromotionPairOverrideSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1).nullable(),
});

export const albumPromotionPromoteRequestSchema = z
  .object({
    pairs: z.array(albumPromotionPairOverrideSchema).max(500).default([]),
    /** Return the mapping these fixes give and move nothing. */
    dry_run: z.boolean().default(false),
  })
  .default({ pairs: [], dry_run: false });

export const albumPromotionResultSchema = z.object({
  /** What became of the wanted album: `passed`, or `removed` when nothing was left on it. */
  wanted_album: z.enum(["passed", "removed"]),
  pairs: z.number().int().nonnegative(),
  /** Rows moved or merged per table (and `tracks.audio` / `tracks.fields` for columns). */
  moved: z.record(z.string(), z.number().int().nonnegative()),
});

export const albumPromotionPromoteResponseSchema = z.object({
  promotion: albumPromotionSchema,
  mapping: albumPromotionMappingSchema.nullable(),
  /** Null on a dry run. */
  result: albumPromotionResultSchema.nullable(),
  /** True when it was already promoted: nothing moved this time. */
  already_promoted: z.boolean(),
});

export const albumPromotionKeepResponseSchema = z.object({
  promotion: albumPromotionSchema,
});

export type AlbumPromotionStatus = z.infer<typeof albumPromotionStatusSchema>;
/** What a client sends (`friend_id` is coerced from the query string on the server). */
export type AlbumPromotionListQuery = {
  friend_id?: number;
  release_id?: string;
  status?: AlbumPromotionStatus;
};
export type AlbumPromotionAlbum = z.infer<typeof albumPromotionAlbumSchema>;
export type AlbumPromotion = z.infer<typeof albumPromotionSchema>;
export type AlbumPromotionTrack = z.infer<typeof albumPromotionTrackSchema>;
export type AlbumPromotionPair = z.infer<typeof albumPromotionPairSchema>;
export type AlbumPromotionMapping = z.infer<typeof albumPromotionMappingSchema>;
export type AlbumPromotionDetail = z.infer<typeof albumPromotionDetailSchema>;
export type AlbumPromotionListResponse = z.infer<typeof albumPromotionListResponseSchema>;
export type AlbumPromotionPairOverride = z.infer<typeof albumPromotionPairOverrideSchema>;
export type AlbumPromotionPromoteRequest = z.input<typeof albumPromotionPromoteRequestSchema>;
export type AlbumPromotionResult = z.infer<typeof albumPromotionResultSchema>;
export type AlbumPromotionPromoteResponse = z.infer<typeof albumPromotionPromoteResponseSchema>;
export type AlbumPromotionKeepResponse = z.infer<typeof albumPromotionKeepResponseSchema>;

export const albumPromotionJsonSchemas = {
  AlbumPromotion: z.toJSONSchema(albumPromotionSchema),
  AlbumPromotionList: z.toJSONSchema(albumPromotionListResponseSchema),
  AlbumPromotionDetail: z.toJSONSchema(albumPromotionDetailSchema),
  AlbumPromotionPromoteRequest: z.toJSONSchema(albumPromotionPromoteRequestSchema, {
    io: "input",
  }),
  AlbumPromotionPromoteResponse: z.toJSONSchema(albumPromotionPromoteResponseSchema),
  AlbumPromotionKeepResponse: z.toJSONSchema(albumPromotionKeepResponseSchema),
};
