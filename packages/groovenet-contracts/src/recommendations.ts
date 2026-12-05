import { z } from "zod";
import { recommendationScopeSchema } from "./settings.js";
import {
  candidateRankingSchema,
  rankingConfigSchema,
  rankingRefSchema,
  rankingSurfaceSchema,
} from "./ranking.js";

// Recommendation candidates retrieved from the identity and audio-vibe
// embedding indexes (#1020).

export const RECOMMENDATION_MODES = ["combined", "identity", "audio"] as const;
export const recommendationModeSchema = z.enum(RECOMMENDATION_MODES);
export type RecommendationMode = z.infer<typeof recommendationModeSchema>;

/**
 * Where candidates may come from. `scope` omitted means the library's saved
 * setting (default `library`); `library_friend_id` omitted means the seed's
 * library (the first seed's, for a batch).
 */
const scopeParams = {
  scope: recommendationScopeSchema.optional().meta({
    description:
      "`library` keeps candidates to `library_friend_id`'s library; `all` searches every library. Omitted, that library's saved setting applies.",
  }),
  library_friend_id: z.number().int().optional().meta({
    description: "Defaults to the (first) seed track's library.",
  }),
};

/** Opt-in ranking breakdown (#1191): additive, never reorders or filters. */
const rankingParams = {
  breakdown: z.boolean().optional().meta({
    description:
      "Attach each candidate's `ranking`: its score, hard-constraint result and per-signal breakdown. Off by default; the order and set of candidates never change.",
  }),
  ranker: rankingRefSchema.optional().meta({
    description:
      "What the breakdown ranks with: a preset (`default`, `beatmatcher`, `selector`), a built-in config (`blend`, `mixable`, `strict`) or a stored ranking profile's id. Omitted, the library's active profile for `recommendations` (`default` until one is chosen).",
  }),
};

/**
 * The wire query. Defaults (200 / 200 / 10, mode `combined`) and text coercion
 * belong to the route; the limits it enforces are 0-1000.
 */
export const recommendationsQuerySchema = z.object({
  track_id: z.string().min(1),
  friend_id: z.number().int(),
  mode: recommendationModeSchema.optional(),
  limit_identity: z.number().int().optional(),
  limit_audio: z.number().int().optional(),
  ivfflat_probes: z.number().int().optional(),
  ...scopeParams,
  ...rankingParams,
});
export type RecommendationsQuery = z.infer<typeof recommendationsQuerySchema>;

export const recommendationSeedTrackSchema = z.object({
  track_id: z.string().min(1),
  friend_id: z.number().int(),
});
export type RecommendationSeedTrack = z.infer<typeof recommendationSeedTrackSchema>;

export const recommendationsBatchBodySchema = z.object({
  tracks: z.array(recommendationSeedTrackSchema).min(1).max(100),
  limit_identity: z.number().int().optional().meta({ description: "1-1000. Defaults to 200." }),
  limit_audio: z.number().int().optional().meta({ description: "1-1000. Defaults to 200." }),
  ivfflat_probes: z.number().int().optional().meta({
    description: "pgvector ivfflat probes; higher is more accurate and slower. Defaults to 10.",
  }),
  ...scopeParams,
  ...rankingParams,
  ranking_config: rankingConfigSchema.optional().meta({
    description:
      "A whole ranking config to score the breakdown with instead of `ranker`, for previewing an unsaved profile (#1192). Needs `breakdown`.",
  }),
  era_year: z.enum(["pressing", "original", "original_earlier"]).optional().meta({
    description:
      "Which year the era signal reads (#1338, #1365): `pressing` (the default), the record's own year; `original`, the album's original year from its Discogs master, else its pressing year; or `original_earlier`, the earlier of the two, so only a reissue's original year moves it. Sets each candidate's `eraBucket`.",
  }),
});
export type RecommendationsBatchBody = z.infer<typeof recommendationsBatchBodySchema>;

export const seedEmbeddingsSchema = z.object({
  identity: z.boolean(),
  audio: z.boolean(),
});
export type SeedEmbeddings = z.infer<typeof seedEmbeddingsSchema>;

export const recommendationCandidateMetadataSchema = z
  .object({
    bpm: z.number().nullable(),
    key: z.string().nullable(),
    keyConfidence: z.number().nullable(),
    tempoConfidence: z.number().nullable(),
    eraBucket: z.string().nullable(),
    tags: z.array(z.string()),
    genreRefs: z.array(z.object({ id: z.string(), parentId: z.string().nullable() })),
    styles: z.array(z.string()),
    energy: z.number().nullable(),
    danceability: z.number().nullable(),
    title: z.string(),
    artist: z.string(),
    album: z.string(),
    year: z.string().nullable(),
    genres: z.array(z.string()),
    starRating: z.number().nullable(),
    albumOwnership: z.enum(["owned", "wanted", "passed"]).optional(),
    albumThumbnail: z.string().nullable(),
    moodHappy: z.number().nullable(),
    moodSad: z.number().nullable(),
    moodRelaxed: z.number().nullable(),
    moodAggressive: z.number().nullable(),
  })
  .passthrough();

export const recommendationCandidateSchema = z.object({
  trackId: z.string(),
  friendId: z.number().int(),
  simIdentity: z.number().nullable(),
  simAudio: z.number().nullable(),
  metadata: recommendationCandidateMetadataSchema,
  /** Present only when the request set `breakdown`. */
  ranking: candidateRankingSchema.optional(),
});
export type RecommendationCandidate = z.infer<typeof recommendationCandidateSchema>;

export const recommendationStatsSchema = z.object({
  identityCount: z.number().int(),
  audioCount: z.number().int(),
  unionCount: z.number().int(),
  timingMs: z.object({
    identityQuery: z.number().int(),
    audioQuery: z.number().int(),
    total: z.number().int(),
  }),
});

export const recommendationsResponseSchema = z.object({
  seedTrackId: z.string(),
  seedFriendId: z.number().int(),
  seedEmbeddings: seedEmbeddingsSchema,
  /** The scope these candidates were drawn from, after applying the saved setting. */
  scope: recommendationScopeSchema,
  /** The library they were limited to; null when every library was searched. */
  libraryFriendId: z.number().int().nullable(),
  candidates: z.array(recommendationCandidateSchema),
  stats: recommendationStatsSchema,
  /** Which config and seed the candidates' `ranking` used; present only with `breakdown`. */
  ranking: z
    .object({
      /** The preset, built-in config or stored profile id that ranked them. */
      config: z.string(),
      surface: rankingSurfaceSchema,
      /** True when the stored profile asked for no longer parses, so Default ranked instead. */
      fallback: z.boolean().optional(),
      /** The track scored against: the seed, or a batch's last track. */
      seed: z.object({ trackId: z.string(), friendId: z.number().int() }),
    })
    .optional(),
});
export type RecommendationsResponse = z.infer<typeof recommendationsResponseSchema>;

export const recommendationJsonSchemas = {
  RecommendationCandidate: z.toJSONSchema(recommendationCandidateSchema),
  RecommendationsBatchRequest: z.toJSONSchema(recommendationsBatchBodySchema, { io: "input" }),
  RecommendationsResponse: z.toJSONSchema(recommendationsResponseSchema),
} as const;
